import { useRef, useState } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, FormModal, Page, Panel, Select, TextArea } from "../components/ui.tsx";
import { useCommandKey } from "../lib/commands.ts";
import { calendarLabel, expenseCategories, formatRupiah, jakartaDay, parseExpenseAmount } from "../lib/finance.ts";
import type { ExpenseCategory } from "../lib/finance.ts";
import { request, RequestError, SessionExpired } from "./Operations.tsx";
import { formText, RecordResults, useRecordPage } from "./OperationsRecords.tsx";
import "../styles/expenses.css";

type Expense = {
  id: number; paid_on: string; category: ExpenseCategory; description: string; amount: string;
  reference: string | null; voided_at: string | null; void_reason: string | null;
};
type Filters = { from: string; to: string; category: string; status: string };
const initialFilters: Filters = { from: "", to: "", category: "", status: "active" };
const amountHint = "Isi rupiah bulat tanpa titik atau koma. Maksimal Rp1 triliun.";
function expenseRow(value: Expense) {
  if (!value || !Number.isSafeInteger(value.id) || typeof value.amount !== "string" || !parseExpenseAmount(value.amount)
      || typeof value.paid_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.paid_on) || !Object.hasOwn(expenseCategories, value.category)) {
    throw new RequestError("Respons pengeluaran belum lengkap. Periksa daftar sebelum mencoba lagi.", 200);
  }
  return value;
}

export function Expenses({ csrf, accountId, onExpired, openEditor, closeEditorRoute }: {
  csrf: string; accountId: number; onExpired: () => void; openEditor: boolean; closeEditorRoute: () => void;
}) {
  const [draft, setDraft] = useState(initialFilters);
  const [filters, setFilters] = useState(initialFilters);
  const [filterError, setFilterError] = useState("");
  const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ""));
  const listing = useRecordPage<Expense>("expenses", onExpired, params);
  const [editor, setEditor] = useState(false);
  const [voiding, setVoiding] = useState<Expense>();
  const [note, setNote] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [recovering, setRecovering] = useState(false);
  const command = useCommandKey(`expenses:${accountId}`);
  const [pending, setPending] = useState(() => command.pending());
  const feedback = useRef<HTMLParagraphElement>(null);
  const filtered = Boolean(filters.from || filters.to || filters.category || filters.status !== "active");
  const today = jakartaDay();
  const apply = (values: Filters) => {
    setFilters(values); setDraft(values); listing.setPage(1); setFilterError("");
  };
  const change = (key: keyof Filters, value: string) => setDraft((previous) => ({ ...previous, [key]: value }));
  function saved(row: Expense, message: string) {
    setNote(message);
    apply({ ...initialFilters, from: row.paid_on, to: row.paid_on, status: "all" }); listing.reload();
  }
  function closeEditor() {
    setEditor(false);
    if (openEditor) closeEditorRoute();
    window.requestAnimationFrame(() => feedback.current?.focus());
  }
  async function create(form: FormData) {
    const amount = parseExpenseAmount(formText(form, "amount"));
    if (!amount) throw new RequestError(amountHint, 422, { amount: [amountHint] });
    const payload = {
      paid_on: formText(form, "paid_on"), category: formText(form, "category"), description: formText(form, "description"),
      amount, reference: formText(form, "reference") || null,
    };
    // Even if the response was interrupted, re-use the original request ID. The
    // server rejects a different payload if it already recorded that command.
    const hadPending = command.pending();
    const id = hadPending ? command.current() : command.current(payload);
    setPending(true);
    try {
      const result = expenseRow(await request<Expense>("expenses", "POST", csrf, { ...payload, request_id: id }));
      command.clear(); setPending(false); setRecoveryError("");
      saved(result, result.voided_at ? `Pengeluaran #${result.id} sebelumnya tercatat dan sudah dibatalkan.` : `Pengeluaran #${result.id} tercatat.`);
    } catch (problem) {
      if (problem instanceof SessionExpired) { onExpired(); return; }
      if (!hadPending && problem instanceof RequestError && [400, 403, 413, 422].includes(problem.status)) {
        command.clear(); setPending(false);
      }
      throw problem;
    }
  }
  async function recover() {
    if (!command.pending()) { setPending(false); return; }
    setRecovering(true); setRecoveryError(""); setNote("");
    try {
      const query = new URLSearchParams({ request_id: command.current(), status: "all" });
      const result = await request<{ data: Expense[]; total: number }>(`expenses?${query}`);
      if (result.total === 1 && result.data.length === 1) {
        const row = expenseRow(result.data[0]); command.clear(); setPending(false);
        saved(row, `Pengeluaran #${row.id} ditemukan${row.voided_at ? " dalam arsip pembatalan" : ""}.`);
        window.requestAnimationFrame(() => feedback.current?.focus());
      } else if (result.total === 0 && result.data.length === 0) {
        setRecoveryError("Belum ditemukan. Isi kembali formulir untuk mencoba dengan ID penyimpanan yang sama; jangan mencatat pengeluaran dua kali.");
      } else throw new Error("Hasil pemeriksaan belum dapat dipastikan. Muat ulang dan periksa daftar.");
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired(); else setRecoveryError((problem as Error).message);
    } finally { setRecovering(false); }
  }
  async function cancel(form: FormData) {
    if (!voiding) return;
    try {
      const result = expenseRow(await request<Expense>(`expenses/${voiding.id}/void`, "POST", csrf, { reason: formText(form, "reason") }));
      if (result.id !== voiding.id || !result.voided_at) throw new RequestError("Pembatalan belum terkonfirmasi. Muat ulang daftar.", 200);
      saved(result, `Catatan pengeluaran #${result.id} dibatalkan. Total kas diperbarui.`);
    } catch (problem) { if (problem instanceof SessionExpired) onExpired(); else throw problem; }
  }

  return <Page title="Pengeluaran" icon="wallet" subtitle="Buku kas keluar bengkel. Catat hanya pembayaran yang benar-benar terjadi."
    action={<Button type="button" icon="plus" disabled={recovering} onClick={() => { setNote(""); setEditor(true); }}>Catat pengeluaran</Button>}>
    <p className="expense-policy">Pembayaran pemasok tidak otomatis diambil dari barang masuk, agar tidak tercatat dua kali. Pembatalan hanya mengoreksi catatan, bukan mengembalikan uang.</p>
    {note && <p ref={feedback} tabIndex={-1} className="notice success" role="status">{note}</p>}
    {pending && <div className="notice expense-recovery"><p>Hasil penyimpanan sebelumnya belum terkonfirmasi. Periksa sebelum mencatat pengeluaran lain.</p>
      <Button variant="secondary" type="button" disabled={recovering} onClick={recover}>{recovering ? "Memeriksa…" : "Periksa hasil sebelumnya"}</Button>
      <ErrorMessage error={recoveryError} />
    </div>}
    <Panel title="Daftar pengeluaran" className="expense-ledger">
      <form className="expense-filters" onSubmit={(event) => {
        event.preventDefault();
        if (draft.from && draft.to && draft.from > draft.to) { setFilterError("Tanggal akhir tidak boleh sebelum tanggal awal."); return; }
        apply(draft); listing.reload();
      }}>
        <Field type="date" label="Dari tanggal" value={draft.from} onChange={(event) => change("from", event.target.value)} />
        <Field type="date" label="Sampai tanggal" value={draft.to} onChange={(event) => change("to", event.target.value)} />
        <Select label="Kategori" value={draft.category} onChange={(value) => change("category", value)}><option value="">Semua kategori</option>
          {Object.entries(expenseCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
        <Select label="Status catatan" value={draft.status} onChange={(value) => change("status", value)}>
          <option value="active">Tercatat</option><option value="void">Dibatalkan</option><option value="all">Semua status</option>
        </Select>
        <div className="expense-filter-actions"><Button type="submit" variant="secondary">Terapkan</Button>
          <Button type="button" variant="ghost" onClick={() => { apply(initialFilters); listing.reload(); }}>Reset filter</Button></div>
        {filterError && <ErrorMessage error={filterError} />}
      </form>
      <RecordResults listing={listing} label="pengeluaran" empty={<Empty title={filtered ? "Tidak ada pengeluaran pada filter ini" : "Belum ada pengeluaran tercatat"}
        description={filtered ? "Ubah tanggal, kategori, atau status catatan." : "Gunakan Catat pengeluaran untuk mencatat pembayaran yang sudah dilakukan."} />}>
        {(rows) => <ul className="ops-list expense-list">{rows.map((row) => <li key={row.id} className="expense-entry">
          <div className="expense-entry-detail"><strong>{row.description}</strong><small>{expenseCategories[row.category]} · <time dateTime={row.paid_on}>{calendarLabel(row.paid_on)}</time> · #{row.id}</small>
            {row.reference && <small>Ref. {row.reference}</small>}{row.void_reason && <small>Alasan pembatalan: {row.void_reason}</small>}</div>
          <div className="expense-entry-value"><strong>{formatRupiah(row.amount)}</strong><Badge>{row.voided_at ? "Dibatalkan" : "Tercatat"}</Badge></div>
          {!row.voided_at && <Button type="button" variant="secondary" aria-label={`Batalkan catatan pengeluaran ${row.id}`} onClick={() => {
            setNote(""); setVoiding(row);
          }}>Batalkan</Button>}
        </li>)}</ul>}
      </RecordResults>
    </Panel>
    {(editor || openEditor) && <FormModal title="Catat pengeluaran yang sudah dibayar" onClose={closeEditor} onSubmit={create} submit="Simpan pengeluaran">
      <Field label="Tanggal bayar (WIB)" name="paid_on" type="date" defaultValue={today} min="1000-01-01" max={today} required />
      <Select label="Kategori" name="category" defaultValue="" required><option value="" disabled>Pilih kategori</option>
        {Object.entries(expenseCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      <Field label="Nominal (Rp)" name="amount" inputMode="numeric" pattern="[0-9]{1,13}" maxLength={13} required hint={amountHint} />
      <TextArea label="Keterangan pembayaran" name="description" maxLength={1200} rows={3} required />
      <Field label="Referensi bukti bayar (opsional)" name="reference" maxLength={80} autoComplete="off" />
    </FormModal>}
    {voiding && <FormModal title={`Batalkan pengeluaran #${voiding.id}?`} danger onClose={() => { setVoiding(undefined); window.requestAnimationFrame(() => feedback.current?.focus()); }} onSubmit={cancel} submit="Batalkan catatan">
      <p><strong>{voiding.description}</strong><br />{formatRupiah(voiding.amount)} · {calendarLabel(voiding.paid_on)}</p>
      <p>Nominal ini dikeluarkan dari perhitungan tanggal bayar asal. Riwayat tetap ada; tindakan ini tidak mengembalikan uang.</p>
      <TextArea label="Alasan pembatalan" name="reason" maxLength={1200} required rows={3} />
    </FormModal>}
  </Page>;
}
