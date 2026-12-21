import { useEffect, useState } from "react";
import { Button, Empty, ErrorMessage, Field, Page, Panel } from "../components/ui.tsx";
import { request, SessionExpired } from "./Operations.tsx";
import "../styles/audit.css";

type Entry = {
  id: number; actor: string | null; action: string; module: string; object_id: string;
  document: string | null; recorded_at: string; reason: string | null;
  before_data: Record<string, unknown> | null; after_data: Record<string, unknown> | null;
};
type Result = { data: Entry[]; last_page: number; total: number; page: number; modules: string[] };
const labels: Record<string, string> = {
  identity: "Akun", workshop: "Bengkel", inventory: "Stok", purchasing: "Penerimaan", showroom: "Showroom", finance: "Keuangan",
  "expense.create": "Pengeluaran dicatat", "expense.void": "Catatan pengeluaran dibatalkan",
  paid_on: "Tanggal bayar", category: "Kategori", amount: "Nominal (Rp)", voided: "Dibatalkan",
  login: "Masuk", logout: "Keluar", "login.failed": "Gagal masuk berulang", "staff.create": "Akun staf dibuat",
  "staff.update": "Akses staf diubah", "staff.reset": "Kata sandi staf direset", "owner.recover": "Akses Owner dipulihkan",
  "staff.delete": "Akun staf dihapus", "staff.restore": "Akun staf dipulihkan", "owner.disable": "Akses Owner dinonaktifkan",
  "account.create": "Akun dibuat", role: "Peran", is_active: "Aktif", archived: "Dihapus", status: "Status", revision: "Revisi",
  price: "Harga", quantity: "Jumlah", number: "Nomor", reason: "Alasan", attempts: "Percobaan", total: "Total",
  catalog: "Data master", create: "Dibuat", update: "Diubah", reserve: "Motor direservasi", release: "Reservasi dilepas", sell: "Motor terjual", cancel: "WO dibatalkan", reopen: "WO dibuka kembali",
  estimate: "Estimasi disimpan", approval: "Keputusan pelanggan dicatat", photo: "Foto ditambahkan", issue: "Pemeriksaan dan pemakaian stok",
  return: "Barang dikembalikan", finish: "Pengerjaan selesai", pay: "Pelunasan dicatat", handover: "Motor diserahkan",
  "receipt.create": "Draf penerimaan dibuat", "receipt.update": "Draf penerimaan diubah", "receipt.cancel": "Draf penerimaan dibatalkan",
  "receipt.finalize": "Penerimaan final", "item.create": "Item ditambahkan", "supplier.create": "Pemasok ditambahkan",
  "customer.create": "Pelanggan ditambahkan", "vehicle.create": "Motor pelanggan ditambahkan", lines: "Rincian", kind: "Jenis",
  version: "Versi", movement: "Mutasi", movements: "Mutasi", issued: "Barang keluar", returned: "Barang kembali",
  invoice_number: "Nomor nota", paid: "Lunas", received: "Diterima", method: "Metode", decision: "Keputusan",
  inventory_code: "Kode inventaris", catalog_id: "ID barang", supplier_id: "ID pemasok", customer_id: "ID pelanggan",
  estimate_adjustment_required: "Perlu revisi estimasi", returned_quantity: "Jumlah kembali", issued_quantity: "Jumlah keluar",
  units_per_package: "Unit per kemasan", package_cost: "Modal per kemasan", photos: "Foto", changed_fields: "Kolom diubah",
  replaced_photo_fields: "Foto diganti", duplicate_confirmed: "Duplikat dikonfirmasi", has_contact: "Kontak tersedia",
};
function label(key: string) { return Object.hasOwn(labels, key) ? labels[key] : key.replace(/[._]+/g, " "); }
function Values({ value }: { value: unknown }) {
  if (value == null) return <>Tidak ada</>;
  if (typeof value === "boolean") return <>{value ? "Ya" : "Tidak"}</>;
  if (typeof value !== "object") return <>{String(value)}</>;
  if (Array.isArray(value)) return <ol>{value.map((item, i) => <li key={i}><Values value={item} /></li>)}</ol>;
  return <dl>{Object.entries(value).map(([key, item]) => <div key={key}><dt>{label(key)}</dt><dd><Values value={item} /></dd></div>)}</dl>;
}

export function AuditHistory({ csrf, onExpired }: { csrf: string; onExpired: () => void }) {
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    request<Result>(`audit?page=${page}&${filter}`, "GET", "", undefined, controller.signal)
      .then((next) => { if (!controller.signal.aborted) setResult(next); })
      .catch((err: Error) => {
        if (controller.signal.aborted) return;
        if (err instanceof SessionExpired) onExpired();
        else setError(err.message);
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [csrf, page, filter, reload, onExpired]);
  return <Page title="Riwayat aktivitas" icon="shield" subtitle="Periksa perubahan akun, stok, dan transaksi. Waktu dalam WIB.">
    <form className="panel audit-filter" onSubmit={(event) => {
      event.preventDefault();
      const params = new URLSearchParams();
      for (const [name, value] of new FormData(event.currentTarget)) if (String(value).trim()) params.set(name, String(value).trim());
      if (params.get("from") && params.get("to") && params.get("from")! > params.get("to")!) {
        setError("Tanggal awal tidak boleh sesudah tanggal akhir.");
        return;
      }
      setPage(1); setFilter(params.toString()); setReload((n) => n + 1);
    }} onReset={() => { setPage(1); setFilter(""); setReload((n) => n + 1); }}>
      <Field name="q" type="search" label="Dokumen, ID, atau tindakan" maxLength={100} />
      <Field name="actor" label="Nama petugas" maxLength={100} />
      <label className="field"><span>Modul</span><select name="module"><option value="">Semua modul</option>
        {result?.modules.map((module) => <option key={module} value={module}>{label(module)}</option>)}
      </select></label>
      <Field type="date" name="from" label="Mulai tanggal" />
      <Field type="date" name="to" label="Sampai tanggal" />
      <div className="ops-toolbar"><Button type="submit" disabled={loading}>Terapkan</Button><Button type="reset" variant="secondary">Reset</Button></div>
    </form>
    <ErrorMessage error={error} />
    {loading ? <p role="status">Memuat riwayat…</p> : error ? <Button onClick={() => setReload((n) => n + 1)}>Muat ulang</Button> :
      result && <Panel title={`${result.total} aktivitas`}>
        {!result.data.length ? <Empty title="Tidak ada aktivitas" description="Coba rentang tanggal atau filter lain." /> :
          result.data.map((row) => <details className="audit-change" key={row.id}>
            <summary><strong>{label(row.action)} · {row.document || `${label(row.module)} #${row.object_id}`}</strong>
              <span>{row.actor ?? (row.action === "login.failed" ? "Belum masuk" : "Administrator terminal")} · {row.recorded_at}</span></summary>
            {row.reason && <p>Alasan: {row.reason}</p>}
            <p>Modul: {label(row.module)} · ID {row.object_id}</p>
            {(row.before_data || row.after_data) && <div className="audit-diff">
              <div><h3>Sebelum</h3><Values value={row.before_data} /></div>
              <div><h3>Sesudah</h3><Values value={row.after_data} /></div>
            </div>}
          </details>)}
        {result.last_page > 1 && <div className="ops-toolbar">
          <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
          <span>{page} dari {result.last_page}</span>
          <Button variant="secondary" disabled={page >= result.last_page} onClick={() => setPage(page + 1)}>Berikutnya</Button>
        </div>}
      </Panel>}
  </Page>;
}
