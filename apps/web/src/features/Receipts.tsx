import { useEffect, useId, useRef, useState } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, Page, Panel, Select, TextArea, useDraftGuard } from "../components/ui.tsx";
import { useCommandKey } from "../lib/commands.ts";
import { money } from "../lib/domain.ts";
import { request, RequestError, sections, SessionExpired } from "./Operations.tsx";
import type { Account } from "./Operations.tsx";
import { CatalogPicker, FormFeedback, PickRecordButton, RecordLabel, RecordResults, RecordSearch, useRecordPage } from "./OperationsRecords.tsx";
import type { Choice } from "./OperationsRecords.tsx";

const statuses = { draft: "Draf", final: "Final", cancelled: "Dibatalkan" } as const;
type Status = keyof typeof statuses;
type Receipt = { id: number; number: string; status: Status; revision: number; reference: string; supplier: string; finalized_at: string | null; cancelled_at?: string | null };
type ReceiptLine = { catalog_id: number; name: string; quantity: number; units_per_package: number; package_cost?: number | null };
type Detail = Receipt & {
  supplier_id: number; lines: ReceiptLine[]; can_edit?: boolean; can_finalize?: boolean; can_cancel?: boolean; cancel_reason?: string | null;
};
type Pane = { mode: "detail"; id: number } | { mode: "editor"; initial?: Detail };
type Context = { csrf: string; account: Account; onExpired: () => void };
type PaneActions = { onClose: () => void; onBusy: (busy: boolean) => void; onDirty: (dirty: boolean) => void };
const integer = new Intl.NumberFormat("id-ID");
const timestamp = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const discard = "Perubahan draf belum disimpan. Abaikan perubahan?";
const reasonLimit = 1200;

function receiptDetail(id: number, signal?: AbortSignal): Promise<Detail> {
  return request<Detail>(`receipts/${id}`, "GET", "", undefined, signal).then((result) => {
    if (!result || result.id !== id || typeof result.number !== "string" || !Object.hasOwn(statuses, result.status) ||
        !Number.isSafeInteger(result.revision) || !Array.isArray(result.lines)) {
      throw new RequestError("Rincian penerimaan dari server tidak lengkap. Muat ulang untuk mencoba lagi.", 200);
    }
    return result;
  });
}
function canEdit(detail: Detail, account: Account) {
  return detail.can_edit ?? (account.role === "owner" || (detail.lines.length > 0 && detail.lines.every((line) => line.package_cost != null)));
}

function receiptDate(value?: string | null) {
  const localIso = value?.replace(" ", "T");
  const parsed = localIso ? new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(localIso) ? localIso : `${localIso}+07:00`) : undefined;
  return parsed && Number.isFinite(parsed.getTime()) ? parsed : undefined;
}

function duplicateReference(error: RequestError) {
  return error.status === 409 && (/\breferensi ini sudah tercatat|\breferensi pemasok.*sudah\b/i.test(error.message) || Boolean(error.errors.reference));
}

export function Receipts({ csrf, account, onExpired }: Context) {
  const [filter, setFilter] = useState<Status | "">("");
  const listing = useRecordPage<Receipt>("receipts", onExpired, filter ? { status: filter } : {});
  const [pane, setPane] = useState<Pane>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const origin = useRef<HTMLButtonElement>(null);
  const createId = useId();
  const detailHeadingId = useId();
  useDraftGuard(dirty || busy);

  function open(next: Pane | undefined, trigger?: HTMLButtonElement) {
    if (next?.mode === "detail" && pane?.mode === "detail" && next.id === pane.id) {
      document.getElementById(detailHeadingId)?.focus();
      return;
    }
    if (busy || (dirty && !window.confirm(discard))) return;
    if (trigger) origin.current = trigger;
    setDirty(false);
    setNote("");
    setPane(next);
    if (!next) window.requestAnimationFrame(() => (origin.current?.isConnected ? origin.current : document.getElementById(createId))?.focus());
  }
  function saved(id: number, message: string) {
    setDirty(false);
    setNote(message);
    listing.reload();
    setPane({ mode: "detail", id });
  }
  const activeId = pane?.mode === "detail" ? pane.id : pane?.initial?.id;
  const context = { csrf, account, onExpired };
  const paneActions = { onClose: () => open(undefined), onBusy: setBusy, onDirty: setDirty };

  return <Page title={sections.penerimaan.label} icon={sections.penerimaan.icon} subtitle={sections.penerimaan.hint}
    action={<div className={`ops-receipt-list-actions${pane ? " has-receipt-pane" : ""}`}>
      <Button type="button" icon="refresh" variant="secondary" onClick={listing.reload}>Muat ulang</Button>
      <Button id={createId} type="button" icon="plus" disabled={busy || (pane?.mode === "editor" && !pane.initial)}
        onClick={(event) => open({ mode: "editor" }, event.currentTarget)}>Buat draf</Button>
    </div>}>
    {note && <p className="notice success" role="status">{note}</p>}
    <div className={`ops-grid ops-receipts-grid${pane ? " has-receipt-pane" : ""}`}>
      <Panel title="Daftar penerimaan" className="ops-record-panel">
        <div className="ops-record-filters">
          <RecordSearch label="Cari nomor, referensi, atau pemasok" listing={listing} />
          <Select name="status" label="Status penerimaan" value={filter} onChange={(value) => {
            setFilter(value as Status | "");
            listing.setPage(1);
          }}>
            <option value="">Semua status</option>
            {Object.entries(statuses).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </Select>
        </div>
        <RecordResults listing={listing} label="penerimaan" empty={filter
          ? <Empty title="Tidak ada penerimaan dengan status ini" description="Ubah filter untuk melihat dokumen lain." />
          : <Empty title="Belum ada penerimaan" description="Pilih Buat draf untuk mencatat barang yang masuk." />}>
          {(rows) => <ul className="ops-list">{rows.map((receipt) => <li className="ops-row" key={receipt.id}>
            <RecordLabel icon="receipt" name={receipt.number} detail={`${receipt.supplier} · ${receipt.reference}`} />
            <Badge>{statuses[receipt.status]}</Badge>
            <Button type="button" variant="secondary" aria-label={`Tinjau ${receipt.number}`} aria-current={activeId === receipt.id ? "true" : undefined}
              disabled={busy} onClick={(event) => open({ mode: "detail", id: receipt.id }, event.currentTarget)}>Tinjau</Button>
          </li>)}</ul>}
        </RecordResults>
      </Panel>
      {pane?.mode === "editor" && <ReceiptEditor key={pane.initial?.id ?? "new"} initial={pane.initial} {...context} {...paneActions} onSaved={saved} />}
      {pane?.mode === "detail" && <ReceiptViewer key={pane.id} id={pane.id} titleId={detailHeadingId} {...context} {...paneActions}
        onEdit={(initial) => open({ mode: "editor", initial })} onChanged={(message) => { setNote(message); listing.reload(); }} />}
    </div>
  </Page>;
}

function ReceiptReview({ detail }: { detail: Detail }) {
  const finalized = receiptDate(detail.finalized_at);
  const cancelled = receiptDate(detail.cancelled_at);
  return <>
    <dl className="ops-receipt-meta">
      <div><dt>Pemasok</dt><dd>{detail.supplier}</dd></div>
      <div><dt>Referensi pemasok</dt><dd>{detail.reference}</dd></div>
      <div><dt>Status</dt><dd><Badge>{statuses[detail.status]}</Badge></dd></div>
      {finalized && <div><dt>Difinalisasi</dt><dd><time dateTime={finalized.toISOString()}>{timestamp.format(finalized)} WIB</time></dd></div>}
      {cancelled && <div><dt>Dibatalkan</dt><dd><time dateTime={cancelled.toISOString()}>{timestamp.format(cancelled)} WIB</time></dd></div>}
      {detail.cancel_reason && <div><dt>Alasan pembatalan</dt><dd>{detail.cancel_reason}</dd></div>}
    </dl>
    <ol className="ops-receipt-review">
      {detail.lines.map((line) => <li key={line.catalog_id}>
        <div><strong>{line.name}</strong><small>{integer.format(line.quantity)} kemasan × {integer.format(line.units_per_package)} unit</small></div>
        <div className="ops-receipt-quantity"><strong>{integer.format(line.quantity * line.units_per_package)} unit</strong>
          {line.package_cost != null && <small className="money">{money(line.package_cost)} / kemasan</small>}
        </div>
      </li>)}
    </ol>
    {detail.lines.length > 0 && detail.lines.every((line) => line.package_cost != null) && <p className="ops-receipt-total">
      <span>Total modal</span><strong className="money">{money(detail.lines.reduce((total, line) => total + line.quantity * (line.package_cost ?? 0), 0))}</strong>
    </p>}
  </>;
}

function ReceiptViewer({ id, titleId, account, csrf, onExpired, onBusy, onDirty, onClose, onChanged, onEdit }: Context & PaneActions & {
  id: number; titleId: string; onChanged: (message: string) => void; onEdit: (detail: Detail) => void;
}) {
  const [detail, setDetail] = useState<Detail>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState<RequestError>();
  const [busy, setBusy] = useState(false);
  const [mustReload, setMustReload] = useState(false);
  const [cancelling, showCancellation] = useState(false);
  const [reason, setReason] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const actionError = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const reasonId = useId();
  const cancelId = useId();

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void receiptDetail(id, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setDetail(result);
      setMustReload(false);
      if (result.status !== "draft" || result.can_cancel === false) {
        setReason("");
        showCancellation(false);
        onDirty(false);
      }
    }).catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setLoadError(problem.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, attempt, onDirty, onExpired]);
  useEffect(() => { if (cancelling) document.getElementById(reasonId)?.focus(); }, [cancelling, reasonId]);
  useEffect(() => {
    if (issue && !busy) (issue.errors.reason ? document.getElementById(reasonId) : actionError.current)?.focus();
  }, [issue, busy, reasonId]);

  function reload() {
    setIssue(undefined);
    setLoading(true);
    setLoadError("");
    setAttempt((count) => count + 1);
    heading.current?.focus();
  }
  async function commit(action: "finalize" | "cancel") {
    if (!detail || detail.status !== "draft" || running.current || loading || loadError || mustReload) return;
    if (action === "finalize" ? detail.can_finalize === false || !detail.lines.length : detail.can_cancel === false) return;
    const trimmed = reason.trim();
    if (action === "cancel" && !trimmed) {
      const message = "Tulis alasan pembatalan draf.";
      setIssue(new RequestError(message, 422, { reason: [message] }));
      return;
    }
    const prompt = action === "finalize"
      ? `Finalisasi ${detail.number}? Saldo bertambah sesuai rincian dan penerimaan tidak dapat diedit lagi.`
      : `Batalkan draf ${detail.number}? Draf tidak dapat dipakai lagi; saldo stok tidak berubah.`;
    if (!window.confirm(prompt)) return;
    running.current = true;
    setBusy(true);
    onBusy(true);
    setIssue(undefined);
    try {
      await request(`receipts/${id}/${action}`, "POST", csrf, action === "cancel"
        ? { revision: detail.revision, reason: trimmed } : { revision: detail.revision });
      setReason("");
      onDirty(false);
      showCancellation(false);
      onChanged(action === "finalize" ? "Penerimaan final. Saldo stok diperbarui." : "Draf dibatalkan. Saldo stok tidak berubah.");
      reload();
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else {
        const error = problem instanceof RequestError ? problem : new RequestError("Perubahan belum dapat dipastikan. Muat ulang rincian.", 0);
        setIssue(error);
        if (error.status === 0 || error.status === 409 || error.status >= 500) setMustReload(true);
      }
    } finally {
      running.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  const draft = detail?.status === "draft";
  const disabled = loading || Boolean(loadError) || busy || mustReload;
  const reasonIssue = issue?.errors.reason?.[0];
  return <section className="panel ops-panel ops-record-panel" aria-labelledby={titleId}>
    <div className="ops-pane-heading">
      <h2 ref={heading} tabIndex={-1} id={titleId}>{detail ? `Penerimaan ${detail.number}` : "Rincian penerimaan"}</h2>
      <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Tutup rincian</Button>
    </div>
    {loading && <p className="ops-list-state" role="status">Memuat rincian…</p>}
    {loadError && <ErrorMessage error={loadError} />}
    {issue && <div ref={actionError} tabIndex={-1}><ErrorMessage error={issue.message} /></div>}
    {detail?.lines.length === 0 && <ErrorMessage error="Tidak ada baris barang pada dokumen ini. Tinjau data sebelum finalisasi." />}
    {(detail || loadError || mustReload) && !loading && <Button type="button" icon="refresh" variant="secondary" disabled={busy} onClick={reload}>Muat ulang rincian</Button>}
    {detail && <>
      <ReceiptReview detail={detail} />
      {draft && <>
        {cancelling ? <form className="ops-receipt-cancel" onSubmit={(event) => { event.preventDefault(); void commit("cancel"); }}>
          <TextArea id={reasonId} label="Alasan pembatalan" name="reason" required maxLength={reasonLimit} disabled={busy}
            value={reason} error={reasonIssue} onChange={(value) => {
              setReason(value);
              onDirty(Boolean(value.trim()));
              if (reasonIssue) setIssue(undefined);
            }} />
          <div className="ops-toolbar">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => {
              setReason(""); onDirty(false); showCancellation(false);
              if (reasonIssue) setIssue(undefined);
              window.requestAnimationFrame(() => {
                const trigger = document.getElementById(cancelId);
                if (trigger?.matches(":enabled")) trigger.focus();
                else heading.current?.focus();
              });
            }}>Kembali ke rincian</Button>
            <Button type="submit" variant="danger" disabled={disabled}>{busy ? "Membatalkan…" : "Konfirmasi pembatalan"}</Button>
          </div>
        </form> : <>
          {detail.can_finalize !== false && <p className="ops-list-state">Periksa pemasok, referensi, dan jumlah unit sebelum finalisasi.</p>}
          <div className="ops-toolbar">
            {detail.can_finalize !== false && <Button type="button" disabled={disabled || !detail.lines.length} onClick={() => void commit("finalize")}>
              {busy ? "Memfinalisasi…" : "Finalisasi"}
            </Button>}
            {canEdit(detail, account) && <Button type="button" variant="secondary" disabled={disabled} onClick={() => onEdit(detail)}>Ubah draf</Button>}
            {detail.can_cancel !== false && <Button id={cancelId} type="button" variant="ghost" disabled={disabled} onClick={() => showCancellation(true)}>Batalkan draf</Button>}
          </div>
        </>}
      </>}
    </>}
  </section>;
}

type DraftLine = { row: number; item?: Choice; quantity: string; ratio: string; cost: string };
type Picker = "supplier" | number;
const blankLine = (row: number): DraftLine => ({ row, quantity: "", ratio: "1", cost: "" });

function ReceiptEditor({ initial, csrf, account, onExpired, onClose, onBusy, onDirty, onSaved }: Context & PaneActions & {
  initial?: Detail; onSaved: (id: number, message: string) => void;
}) {
  const [revision, setRevision] = useState(initial?.revision);
  const [supplier, setSupplier] = useState<Choice | undefined>(() => initial && { id: initial.supplier_id, name: initial.supplier });
  const [reference, setReference] = useState(initial?.reference ?? "");
  const [lines, setLines] = useState<DraftLine[]>(() => initial?.lines.length ? initial.lines.map((line, row) => ({ row,
    item: { id: line.catalog_id, name: line.name }, quantity: String(line.quantity), ratio: String(line.units_per_package), cost: String(line.package_cost ?? ""),
  })) : [blankLine(0)]);
  const nextRow = useRef(lines.length);
  const [picker, setPicker] = useState<Picker>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<RequestError>();
  const [focusError, setFocusError] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const [latest, setLatest] = useState<Detail>();
  const [latestError, setLatestError] = useState("");
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const key = useCommandKey(`receipts:${account.id}`);
  const [pendingCreate, setPendingCreate] = useState(() => !initial && key.pending());

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (busy || !focusError) return;
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field && Object.keys(issue?.errors ?? {}).length === 1) field.focus();
    else errorSummary.current?.focus();
    setFocusError(false);
  }, [focusError, busy]);

  function change(field: string) {
    onDirty(true);
    setIssue((previous) => {
      if (!previous) return;
      const errors = Object.fromEntries(Object.entries(previous.errors).filter(([name]) => name !== field && !name.startsWith(`${field}.`)));
      return Object.keys(errors).length || (previous.status !== 422 && !duplicateReference(previous))
        ? new RequestError(previous.message, previous.status, errors) : undefined;
    });
  }
  function lineChange(index: number, values: Partial<DraftLine>, field: string) {
    change(`lines.${index}.${field}`);
    setLines((current) => current.map((line, i) => i === index ? { ...line, ...values } : line));
  }
  const error = (field: string) => issue?.errors[field]?.[0];
  const begin = () => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    onBusy(true);
    return true;
  };
  const finish = () => {
    running.current = false;
    setBusy(false);
    onBusy(false);
  };

  async function checkLatest() {
    if (!initial || !begin()) return;
    setLatestError("");
    try { setLatest(await receiptDetail(initial.id)); }
    catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else setLatestError(problem instanceof Error ? problem.message : "Versi terbaru tidak dapat dimuat.");
    } finally { finish(); }
  }

  async function save() {
    if (needsReview || !begin()) return;
    setIssue(undefined);
    let commandSent = false;
    try {
      if (!supplier || lines.some((line) => !line.item)) {
        const errors: Record<string, string[]> = {};
        if (!supplier) errors.supplier_id = ["Pilih pemasok."];
        lines.forEach((line, index) => { if (!line.item) errors[`lines.${index}.catalog_id`] = ["Pilih suku cadang."]; });
        throw new RequestError("Pilih pemasok dan suku cadang pada semua baris.", 422, errors);
      }
      const payload = { supplier_id: supplier.id, reference: reference.trim(),
        lines: lines.map((line) => ({ catalog_id: line.item!.id, quantity: Number(line.quantity),
          units_per_package: Number(line.ratio), package_cost: Number(line.cost) })) };
      const canonical = { ...payload, lines: [...payload.lines].sort((a, b) => a.catalog_id - b.catalog_id) };
      if (!initial && key.pending() && !key.matches(canonical) && !window.confirm("Permintaan draf sebelumnya belum terkonfirmasi. Periksa daftar penerimaan terlebih dahulu. Lanjutkan hanya jika ingin membuat draf baru dengan isian berbeda.")) return;
      let result: unknown;
      if (initial) {
        result = await request(`receipts/${initial.id}`, "PATCH", csrf, { ...payload, revision });
      } else {
        const requestId = key.current(canonical);
        commandSent = true;
        setPendingCreate(true);
        result = await request<{ id: number }>("receipts", "POST", csrf, { ...payload, request_id: requestId });
      }
      const id = initial?.id ?? (result as { id?: number } | undefined)?.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
        throw new RequestError("Respons penyimpanan tidak lengkap. Periksa daftar sebelum mencoba lagi.", 200);
      }
      if (!initial) { key.clear(); setPendingCreate(false); }
      onSaved(id, initial ? "Perubahan draf tersimpan. Saldo stok belum berubah." : "Draf tersimpan. Tinjau rincian sebelum finalisasi.");
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else {
        const requestError = problem instanceof RequestError ? problem : new RequestError("Draf belum dapat disimpan. Coba lagi.", 0);
        const repeatedReference = duplicateReference(requestError);
        if (initial && !repeatedReference && (requestError.status === 409 || requestError.status === 0 || requestError.status >= 500)) {
          setNeedsReview(true);
          setLatest(undefined);
          setLatestError("");
        }
        // Keep an earlier pending request if these inputs were not sent to the API.
        if (commandSent && (repeatedReference || [400, 403, 413, 422].includes(requestError.status))) { key.clear(); setPendingCreate(false); }
        setIssue(repeatedReference && !requestError.errors.reference
          ? new RequestError("Referensi pemasok sudah dipakai.", 409, { reference: [requestError.message] }) : requestError);
        setFocusError(true);
      }
    } finally { finish(); }
  }

  const selectedLine = typeof picker === "number" ? lines.findIndex((line) => line.row === picker) : -1;
  const newestDraft = latest?.status === "draft" && canEdit(latest, account);
  return <div className="ops-record-stack">
    <form ref={form} className="panel ops-form ops-record-form" aria-labelledby={titleId} aria-busy={busy}
      onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="ops-pane-heading">
        <h2 ref={heading} id={titleId} tabIndex={-1}>{initial ? `Ubah ${initial.number}` : "Draf penerimaan baru"}</h2>
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Tutup formulir</Button>
      </div>
      {pendingCreate && !busy && <p className="notice" role="status">Ada permintaan draf yang belum terkonfirmasi. Isi draf yang sama jika ingin mencoba kembali, atau periksa daftar untuk melihat draf yang sudah tersimpan.</p>}
      {issue && <FormFeedback form={form} summary={errorSummary} errors={issue.errors}
        message={issue.status === 422 && Object.keys(issue.errors).some((field) => field !== "lines") ? "Periksa kembali isian yang ditandai." : issue.message} />}
      <fieldset disabled={busy}>
        <PickRecordButton name="supplier_id" label="Pemasok" placeholder="Cari pemasok" selected={supplier} issue={error("supplier_id")} choose={() => setPicker("supplier")} />
        <Field label="Referensi pemasok" name="reference" maxLength={80} required value={reference} error={error("reference")}
          onChange={(event) => { setReference(event.target.value); change("reference"); }} />
        {error("lines") && <p className="field-error">{error("lines")}</p>}
        {lines.map((line, index) => {
          const path = `lines.${index}`;
          return <fieldset className="ops-receipt-line" key={line.row}>
            <legend>Suku cadang {index + 1}</legend>
            <PickRecordButton name={`${path}.catalog_id`} label={`Barang ${index + 1}`} placeholder="Cari suku cadang" selected={line.item} issue={error(`${path}.catalog_id`) ?? error(path)} choose={() => setPicker(line.row)} />
            <div className="ops-receipt-amounts">
              <Field label="Jumlah kemasan" name={`${path}.quantity`} type="number" inputMode="numeric" min="1" max="10000" step="1" required
                value={line.quantity} error={error(`${path}.quantity`)} onChange={(event) => lineChange(index, { quantity: event.target.value }, "quantity")} />
              <Field label="Unit per kemasan" name={`${path}.units_per_package`} type="number" inputMode="numeric" min="1" max="10000" step="1" required
                value={line.ratio} error={error(`${path}.units_per_package`)} onChange={(event) => lineChange(index, { ratio: event.target.value }, "units_per_package")} />
            </div>
            <Field label="Modal per kemasan (Rp)" name={`${path}.package_cost`} type="number" inputMode="numeric" min="0" max="100000000" step="1" required
              value={line.cost} error={error(`${path}.package_cost`)} onChange={(event) => lineChange(index, { cost: event.target.value }, "package_cost")} />
            {lines.length > 1 && <Button type="button" variant="ghost" aria-label={`Hapus suku cadang ${index + 1}`} onClick={() => {
              change("lines"); setLines((current) => current.filter((row) => row.row !== line.row));
            }}>Hapus baris</Button>}
          </fieldset>;
        })}
        <div className="ops-toolbar">
          {lines.length < 50 && <Button type="button" variant="secondary" onClick={() => {
            const row = blankLine(nextRow.current++);
            change("lines"); setLines((current) => [...current, row]);
          }}>Tambah baris</Button>}
          <Button type="submit" disabled={needsReview}>{busy ? "Memproses…" : initial ? "Simpan perubahan" : "Simpan draf"}</Button>
        </div>
      </fieldset>
    </form>
    {needsReview && <Panel title="Periksa versi server" className="ops-record-panel">
      <p className="ops-list-state">Isian Anda tetap ada. Periksa versi yang sudah tersimpan sebelum mengirim perubahan lagi.</p>
      <Button type="button" variant="secondary" icon="refresh" disabled={busy} onClick={() => void checkLatest()}>
        {busy ? "Memuat versi server…" : "Muat versi server"}
      </Button>
      <ErrorMessage error={latestError} />
      {latest && <>
        <ReceiptReview detail={latest} />
        {newestDraft ? <Button type="button" variant="secondary" disabled={busy || Boolean(latestError)} onClick={() => {
          if (!window.confirm("Gunakan revisi server sebagai dasar? Menyimpan formulir setelah ini akan mengganti rincian draf dengan isian Anda.")) return;
          setRevision(latest.revision);
          setNeedsReview(false);
          setLatest(undefined);
          setIssue(undefined);
          heading.current?.focus();
        }}>Gunakan revisi ini</Button> : <p className="ops-list-state">Dokumen ini tidak dapat diubah lagi. Tutup formulir untuk kembali ke daftar.</p>}
      </>}
    </Panel>}
    {picker === "supplier" && <CatalogPicker group="suppliers" selected={supplier?.id} onClose={() => setPicker(undefined)} onExpired={onExpired}
      onPick={(value) => { setSupplier(value); change("supplier_id"); }} />}
    {selectedLine >= 0 && <CatalogPicker group="parts" selected={lines[selectedLine].item?.id}
      unavailable={lines.flatMap((line) => line.item ? [line.item.id] : [])} onClose={() => setPicker(undefined)} onExpired={onExpired}
      onPick={(value) => lineChange(selectedLine, { item: value }, "catalog_id")} />}
  </div>;
}
