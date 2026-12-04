import { useState } from "react";
import { useCan, useStore, useVisibleTransactions } from "../app/store.tsx";
import {
  Badge,
  Button,
  Empty,
  ErrorMessage,
  Field,
  FormModal,
  Icon,
  LinkButton,
  Page,
  Panel,
  Search,
  Select,
  Tabs,
  href,
  useAction,
  useUnsaved,
} from "../components/ui.tsx";
import {
  balance,
  dateLabel,
  localDay,
  methods,
  money,
  roles,
  stockStatus,
  total,
  uid,
} from "../lib/domain.ts";
import type {
  Method,
  NamedRecord,
  Role,
  Service,
  Settings as SettingsType,
  User,
} from "../lib/domain.ts";

export function Reports() {
  const { state } = useStore();
  const rows = useVisibleTransactions();
  const [tab, setTab] = useState("transactions");
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState(
    new URLSearchParams(location.hash.split("?")[1]).get("status") || "",
  );
  const owner = useCan("settings");
  if (!owner) return <Empty title="Laporan finansial hanya untuk owner" />;
  const within = (date: string) =>
    (!from || localDay(new Date(date)) >= from) &&
    (!to || localDay(new Date(date)) <= to);
  const filtered = rows.filter(
    (t) =>
      within(t.date) &&
      (!kind || t.kind === kind) &&
      (!status || t.paymentStatus === status) &&
      `${t.id} ${t.reference}`.toLowerCase().includes(q.toLowerCase()),
  );
  const paid = filtered.filter(
    (t) => t.status === "Final" && t.paymentStatus === "Paid",
  );
  const stockRows = state.items.filter((i) =>
    `${i.name} ${i.sku}`.toLowerCase().includes(q.toLowerCase()),
  );
  const receiptRows = state.receipts.filter((r) => within(r.date));
  const movementRows = state.movements
    .filter(
      (m) =>
        within(m.date) &&
        `${m.ref} ${m.reason}`.toLowerCase().includes(q.toLowerCase()),
    )
    .slice()
    .reverse();
  return (
    <Page
      title="Laporan operasional"
      subtitle="Ringkasan yang dapat ditelusuri, bukan laporan akuntansi."
    >
      <Panel className="report-filter-panel">
        <div className="report-filter">
          <Search
            value={q}
            onChange={setQ}
            placeholder="Cari nomor referensi"
          />
          <Field
            label="Dari tanggal"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Field
            label="Sampai tanggal"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <Button
            variant="ghost"
            onClick={() => {
              setQ("");
              setFrom("");
              setTo("");
              setStatus("");
              setKind("");
            }}
          >
            Reset
          </Button>
        </div>
      </Panel>
      <div className="report-tabs">
        <Tabs
          options={[
            { id: "transactions", label: "Transaksi" },
            { id: "reconciliation", label: "Rekonsiliasi" },
            { id: "stock", label: "Stok" },
            { id: "receipt", label: "Barang masuk" },
            { id: "usage", label: "Pemakaian" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {["transactions", "reconciliation"].includes(tab) && (
        <>
          <div className="report-metrics">
            <Panel className="report-metric">
              <span>Pendapatan final</span>
              <strong className="stat-money">
                {money(paid.reduce((n, t) => n + total(t), 0))}
              </strong>
              <small>{paid.length} transaksi lunas</small>
            </Panel>
            <Panel className="report-metric">
              <span>Menunggu pembayaran</span>
              <strong className="stat-number">
                {
                  filtered.filter(
                    (t) =>
                      t.status !== "Batal" && t.paymentStatus === "Pending",
                  ).length
                }
              </strong>
              <small>Tidak termasuk pendapatan</small>
            </Panel>
            <Panel className="report-metric">
              <span>Refund tertunda</span>
              <strong className="stat-money">
                {money(
                  state.refunds
                    .filter((r) => r.status === "Refund Pending")
                    .reduce((n, r) => n + r.amount, 0),
                )}
              </strong>
              <small>Catatan pengembalian dana</small>
            </Panel>
          </div>
          <Panel className="report-table-panel">
            <div className="toolbar">
              <select
                className="report-filter-select"
                aria-label="Filter domain"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="">Semua domain</option>
                <option>Servis</option>
                <option>Barang</option>
                <option>Motor</option>
              </select>
              <select
                className="report-filter-select"
                aria-label="Status pembayaran"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">Semua pembayaran</option>
                {["Pending", "Paid", "Failed", "Expired", "Cancelled"].map(
                  (s) => (
                    <option key={s}>{s}</option>
                  ),
                )}
              </select>
            </div>
            <div className="table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Transaksi</th>
                    <th>Metode</th>
                    <th>Nominal</th>
                    <th>Status pembayaran</th>
                    <th>
                      {tab === "reconciliation"
                        ? "Verifikator / referensi"
                        : "Status dokumen"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((t) => (
                    <tr key={t.id}>
                      <td className="report-id-cell">
                        <a
                          className="stack-link"
                          href={href(`/transaksi/${t.id}`)}
                        >
                          <strong>{t.id}</strong>
                          <small>
                            {t.kind} · {dateLabel(t.date)}
                            {t.corrects ? ` · Koreksi ${t.corrects}` : ""}
                          </small>
                        </a>
                      </td>
                      <td className="report-method-cell">
                        {t.method || "Belum dipilih"}
                      </td>
                      <td className="report-amount-cell">{money(total(t))}</td>
                      <td className="report-status-cell">
                        <Badge>{t.paymentStatus}</Badge>
                      </td>
                      <td className="report-secondary-cell">
                        {tab === "reconciliation" ? (
                          <>
                            <strong>
                              {t.verifier || "Belum diverifikasi"}
                            </strong>
                            <small className="block muted">
                              {t.reference || "Tanpa referensi"} ·{" "}
                              {dateLabel(t.paidAt, true)}
                            </small>
                          </>
                        ) : (
                          <Badge>{t.status}</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-report">
              {filtered.map((t) => (
                <a
                  key={t.id}
                  className="report-card"
                  href={href(`/transaksi/${t.id}`)}
                >
                  <div className="report-card-top">
                    <span className="report-card-id">
                      <strong>{t.id}</strong>
                      <small>
                        {t.kind} · {dateLabel(t.date)}
                      </small>
                    </span>
                    <Badge>{t.paymentStatus}</Badge>
                  </div>
                  <div className="report-card-bottom">
                    <span>
                      <small>Metode</small>
                      <strong>{t.method || "Belum dipilih"}</strong>
                    </span>
                    <span>
                      <small>Nominal</small>
                      <strong>{money(total(t))}</strong>
                    </span>
                  </div>
                </a>
              ))}
            </div>
            {!filtered.length && <Empty />}
          </Panel>
        </>
      )}
      {tab === "stock" && (
        <Panel className="report-table-panel" title="Saldo persediaan">
          <div className="table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th>Barang</th>
                  <th>Saldo</th>
                  <th>Modal rata-rata</th>
                  <th>Harga jual</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {stockRows.map((i) => (
                  <tr key={i.id}>
                    <td className="report-id-cell">
                      <a className="stack-link" href={href(`/stok/${i.id}`)}>
                        <strong>{i.name}</strong>
                        <small>{i.sku}</small>
                      </a>
                    </td>
                    <td className="report-amount-cell">
                      {balance(state, i.id)} {i.unit}
                    </td>
                    <td>{money(i.cost)}</td>
                    <td className="report-amount-cell">{money(i.price)}</td>
                    <td className="report-status-cell">
                      <Badge>{stockStatus(state, i)}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-report">
            {stockRows.map((i) => (
              <a
                key={i.id}
                className="report-card"
                href={href(`/stok/${i.id}`)}
              >
                <div className="report-card-top">
                  <span className="report-card-id">
                    <strong>{i.name}</strong>
                    <small>{i.sku}</small>
                  </span>
                  <Badge>{stockStatus(state, i)}</Badge>
                </div>
                <div className="report-card-bottom">
                  <span>
                    <small>Saldo</small>
                    <strong>
                      {balance(state, i.id)} {i.unit}
                    </strong>
                  </span>
                  <span>
                    <small>Harga jual</small>
                    <strong>{money(i.price)}</strong>
                  </span>
                </div>
              </a>
            ))}
          </div>
          {!stockRows.length && <Empty />}
        </Panel>
      )}
      {tab === "receipt" && (
        <Panel className="report-receipt-panel" title="Penerimaan supplier">
          {receiptRows.map((r) => (
            <a
              className="list-row report-receipt-row"
              href={href(`/penerimaan/${r.id}`)}
              key={r.id}
            >
              <span>
                <strong>{r.id}</strong>
                <small>
                  {dateLabel(r.date)} ·{" "}
                  {state.suppliers.find((s) => s.id === r.supplierId)?.name}
                </small>
              </span>
              <strong>
                {money(r.lines.reduce((n, l) => n + l.qty * l.cost, 0))}
              </strong>
              <Badge>{r.status}</Badge>
            </a>
          ))}
          {!receiptRows.length && <Empty title="Belum ada penerimaan" />}
        </Panel>
      )}
      {tab === "usage" && (
        <Panel className="report-table-panel" title="Pemakaian & pergerakan barang">
          <div className="table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Barang</th>
                  <th>Referensi</th>
                  <th>Jumlah</th>
                  <th>Petugas</th>
                </tr>
              </thead>
              <tbody>
                {movementRows.map((m) => (
                  <tr key={m.id}>
                    <td className="report-time-cell">
                      {dateLabel(m.date, true)}
                    </td>
                    <td className="report-id-cell">
                      {state.items.find((i) => i.id === m.itemId)?.name}
                    </td>
                    <td className="report-secondary-cell">
                      <strong>{m.ref}</strong>
                      <small className="block muted">{m.reason}</small>
                    </td>
                    <td
                      className={
                        m.qty > 0
                          ? "report-amount-cell success-text"
                          : "report-amount-cell danger-text"
                      }
                    >
                      {m.qty > 0 ? "+" : ""}
                      {m.qty}
                    </td>
                    <td>{m.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-report">
            {movementRows.map((m) => (
              <div className="report-card report-movement-card" key={m.id}>
                <div className="report-card-top">
                  <span className="report-card-id">
                    <strong>{m.ref}</strong>
                    <small>{dateLabel(m.date, true)}</small>
                  </span>
                  <span
                    className={m.qty > 0 ? "success-text" : "danger-text"}
                  >
                    {m.qty > 0 ? "+" : ""}
                    {m.qty}
                  </span>
                </div>
                <div className="report-card-bottom">
                  <span>
                    <small>Barang</small>
                    <strong>
                      {state.items.find((i) => i.id === m.itemId)?.name}
                    </strong>
                  </span>
                  <span>
                    <small>Petugas</small>
                    <strong>{m.actor}</strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
          {!movementRows.length && <Empty />}
        </Panel>
      )}
    </Page>
  );
}
export function AuditPage() {
  const { state } = useStore();
  const owner = useCan("settings");
  const [q, setQ] = useState("");
  const [module, setModule] = useState("");
  const [actor, setActor] = useState("");
  const [date, setDate] = useState("");
  if (!owner) return <Empty title="Audit hanya tersedia untuk owner" />;
  const rows = state.audit.filter(
    (a) =>
      (!module || a.module === module) &&
      (!actor || a.actor === actor) &&
      (!date || localDay(new Date(a.date)) === date) &&
      `${a.ref} ${a.action} ${a.detail}`
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  return (
    <Page
      title="Audit aktivitas"
      subtitle="Histori tindakan, bukan tempat mengubahnya."
    >
      <Panel className="audit-filter-panel">
        <div className="toolbar">
          <Search
            value={q}
            onChange={setQ}
            placeholder="Cari aksi atau referensi"
          />
          <div className="toolbar-filters">
            <select
              className="audit-filter-select"
              aria-label="Modul audit"
              value={module}
              onChange={(e) => setModule(e.target.value)}
            >
              <option value="">Semua modul</option>
              {[...new Set(state.audit.map((a) => a.module))].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <select
              className="audit-filter-select"
              aria-label="Pengguna audit"
              value={actor}
              onChange={(e) => setActor(e.target.value)}
            >
              <option value="">Semua pengguna</option>
              {[...new Set(state.audit.map((a) => a.actor))].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input
              className="audit-filter-date"
              aria-label="Tanggal audit"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <span className="audit-count">{rows.length} event</span>
        </div>
      </Panel>
      <Panel className="audit-panel">
        <div className="audit-list">
          {rows.map((a) => (
            <details key={a.id} className="audit-event">
              <summary>
                <span className="audit-icon audit-event-icon">
                  <Icon name="shield" size={17} />
                </span>
                <span className="audit-event-body">
                  <strong>{a.action}</strong>
                  <small>
                    {a.actor} · {a.module} · {a.ref}
                  </small>
                </span>
                <time>{dateLabel(a.date, true)}</time>
                <Icon name="down" size={15} />
              </summary>
              <div className="audit-event-detail">
                <p>{a.detail || "Tidak ada catatan tambahan."}</p>
                <small>ID event: {a.id}</small>
              </div>
            </details>
          ))}
        </div>
        {!rows.length && <Empty />}
      </Panel>
      <p className="field-hint audit-note">
        Audit demo tersimpan lokal dan bukan bukti audit yang aman. Backend
        perlu mencatat aktivitas secara immutable.
      </p>
    </Page>
  );
}
function downloadBackup() {
  const raw = localStorage.getItem("garasi-hobby-demo-v1") || "{}";
  const blob = new Blob([raw], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `garasi-hobby-demo-${localDay()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
export function Settings() {
  const { state, run, notify, reset, storageError } = useStore();
  const owner = useCan("settings");
  const [tab, setTab] = useState("business");
  const [value, setValue] = useState<SettingsType>(
    structuredClone(state.settings),
  );
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { error, action } = useAction();
  useUnsaved(dirty);
  if (!owner) return <Empty title="Pengaturan hanya untuk owner" />;
  const update = (v: Partial<SettingsType>) => {
    setValue({ ...value, ...v });
    setDirty(true);
  };
  return (
    <Page
      title="Pengaturan"
      subtitle="Identitas garasi, cara kerja tim."
      action={
        <>
          <LinkButton secondary to="/pengaturan/master">
            Master data
          </LinkButton>
          <LinkButton secondary to="/pengaturan/pengguna">
            Pengguna & akses
          </LinkButton>
        </>
      }
    >
      <div className="settings-tabs">
        <Tabs
          options={[
            { id: "business", label: "Usaha" },
            { id: "payments", label: "Pembayaran" },
            { id: "policy", label: "Kebijakan" },
            { id: "demo", label: "Data demo" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          action(() => {
            run({ type: "settings", value });
            setDirty(false);
            notify("Pengaturan tersimpan.");
          });
        }}
      >
        {tab === "business" && (
          <Panel className="settings-panel" title="Identitas usaha">
            <div className="form-stack narrow">
              <Field
                label="Nama usaha"
                value={value.name}
                onChange={(e) => update({ name: e.target.value })}
                required
                maxLength={100}
              />
              <Field
                label="Alamat pada nota"
                value={value.address}
                onChange={(e) => update({ address: e.target.value })}
                maxLength={500}
              />
              <Field
                label="Kontak"
                value={value.contact}
                onChange={(e) => update({ contact: e.target.value })}
                maxLength={80}
              />
              <Field
                label="Catatan nota"
                value={value.note}
                onChange={(e) => update({ note: e.target.value })}
                maxLength={500}
              />
              <div className="form-grid">
                <Field label="Mata uang" value="IDR (Rupiah)" disabled />
                <Field label="Zona waktu" value="Asia/Jakarta" disabled />
              </div>
              <p className="field-hint">
                Satu lokasi: Priok. Logo mengikuti wordmark desain.
              </p>
            </div>
          </Panel>
        )}
        {tab === "payments" && (
          <Panel className="settings-panel" title="Metode pembayaran">
            <div className="settings-list">
              {methods.map((m) => (
                <label key={m} className="setting-row">
                  <span className="part-icon">
                    <Icon name="wallet" />
                  </span>
                  <span>
                    <strong>{m}</strong>
                    <small>
                      {["Tunai", "Transfer bank"].includes(m)
                        ? "Konfirmasi manual oleh staf berizin"
                        : "Gateway · belum terhubung"}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    checked={value.methods.includes(m)}
                    onChange={(e) =>
                      update({
                        methods: e.target.checked
                          ? [...value.methods, m]
                          : value.methods.filter((x) => x !== m),
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <p className="notice">
              Provider belum dipilih. QRIS dan e-wallet hanya simulator lokal;
              tidak meminta API key atau mengirim pembayaran.
            </p>
          </Panel>
        )}
        {tab === "policy" && (
          <Panel className="settings-panel" title="Kontrol operasional">
            <div className="form-grid">
              <Field
                label="Batas diskon staf (%)"
                type="number"
                min={0}
                max={100}
                value={value.discountLimit}
                onChange={(e) =>
                  update({ discountLimit: Number(e.target.value) })
                }
              />
              <Field
                label="Sesi tidak aktif (menit)"
                type="number"
                min={1}
                max={1440}
                value={value.sessionMinutes}
                onChange={(e) =>
                  update({ sessionMinutes: Number(e.target.value) })
                }
              />
              <Field
                label="Ambang kenaikan estimasi (Rp)"
                type="number"
                min={0}
                step={1}
                value={value.estimateAmount}
                onChange={(e) =>
                  update({ estimateAmount: Number(e.target.value) })
                }
              />
              <Field
                label="Ambang kenaikan estimasi (%)"
                type="number"
                min={0}
                max={100}
                value={value.estimatePercent}
                onChange={(e) =>
                  update({ estimatePercent: Number(e.target.value) })
                }
              />
            </div>
            <p className="field-hint">
              Persetujuan ulang diperlukan ketika salah satu ambang kenaikan
              terlewati. Harga satuan tetap mengikuti master.
            </p>
          </Panel>
        )}
        {tab === "demo" ? (
          <Panel className="settings-panel settings-demo-panel" title="Penyimpanan browser">
            <p>
              Semua data di aplikasi ini adalah contoh. Jangan memasukkan data
              pribadi, kredensial, atau pembayaran nyata.
            </p>
            <ErrorMessage error={storageError} />
            <div className="inline settings-demo-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={downloadBackup}
                icon="receipt"
              >
                Unduh cadangan JSON
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => setConfirm(true)}
              >
                Reset data demo
              </Button>
            </div>
            <p className="field-hint">
              Reset hanya menghapus data demo aplikasi ini pada browser ini;
              tidak mengubah dokumen proyek atau Stitch.
            </p>
            <LinkButton secondary to="/status">
              Lihat state sistem
            </LinkButton>
          </Panel>
        ) : (
          <>
            <ErrorMessage error={error} />
            <div className="form-actions settings-form-actions">
              <span className="muted">
                {dirty ? "Perubahan belum disimpan" : "Pengaturan tersimpan"}
              </span>
              <Button type="submit">Simpan pengaturan</Button>
            </div>
          </>
        )}
      </form>
      {confirm && (
        <FormModal
          title="Reset data demo?"
          danger
          submit="Hapus dan muat contoh awal"
          onClose={() => setConfirm(false)}
          onSubmit={() => {
            reset();
          }}
        >
          <p>
            Semua perubahan lokal Garasi Hobby pada browser ini akan dihapus
            permanen. Unduh cadangan JSON sebelum melanjutkan.
          </p>
          <Field
            label="Ketik RESET untuk mengonfirmasi"
            name="confirmation"
            required
            pattern="RESET"
          />
        </FormModal>
      )}
    </Page>
  );
}
const permissionOptions = [
  { id: "motor.finalize", label: "Finalisasi penjualan motor" },
  { id: "receipt.create", label: "Buat penerimaan barang" },
  { id: "receipt.finalize", label: "Finalisasi penerimaan barang" },
  { id: "inventory.manage", label: "Kelola master barang" },
  { id: "stock.adjust", label: "Penyesuaian stok" },
  { id: "refund.manage", label: "Catat refund" },
  { id: "suppliers", label: "Kelola supplier" },
];
export function Users() {
  const { state, run, notify } = useStore();
  const owner = useCan("settings");
  const [editing, setEditing] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>("Staf Bengkel");
  const [permissions, setPermissions] = useState<string[]>([]);
  if (!owner) return <Empty title="Pengelolaan pengguna hanya untuk owner" />;
  function edit(u: User | null) {
    setEditing(u);
    setRole(u?.role || "Staf Bengkel");
    setPermissions(u?.permissions || []);
    setOpen(true);
  }
  return (
    <Page
      title="Pengguna & akses"
      back="/pengaturan"
      action={
        <Button icon="plus" onClick={() => edit(null)}>
          Tambah pengguna demo
        </Button>
      }
    >
      <div className="users-overview">
        <div className="users-metric">
          <span>Total pengguna</span>
          <strong>{state.users.length}</strong>
          <small>akun demo terdaftar</small>
        </div>
        <div className="users-metric">
          <span>Aktif</span>
          <strong className="success-text">
            {state.users.filter((u) => u.active).length}
          </strong>
          <small>dapat digunakan</small>
        </div>
        <div className="users-metric">
          <span>Nonaktif</span>
          <strong className="amber-text">
            {state.users.filter((u) => !u.active).length}
          </strong>
          <small>akses dimatikan</small>
        </div>
      </div>
      <Panel className="users-panel">
        <div className="table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th>Pengguna</th>
                <th>Role</th>
                <th>Status</th>
                <th scope="col">
                  <span className="sr-only">Tindakan</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {state.users.map((u) => (
                <tr key={u.id}>
                  <td className="users-identity-cell">
                    <span className="user-cell">
                      <span className="avatar">{u.name[0]}</span>
                      <span>
                        <strong>{u.name}</strong>
                        <small className="block muted">@{u.username}</small>
                      </span>
                    </span>
                  </td>
                  <td className="users-role-cell">{u.role}</td>
                  <td className="users-status-cell">
                    <Badge>{u.active ? "Aktif" : "Nonaktif"}</Badge>
                  </td>
                  <td className="users-action-cell">
                    <button
                      className="icon-button"
                      aria-label={`Ubah akun ${u.name}`}
                      onClick={() => edit(u)}
                    >
                      <Icon name="edit" size={17} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-users">
          {state.users.map((u) => (
            <div className="user-card" key={u.id}>
              <div className="user-card-top">
                <span className="user-card-id">
                  <span className="avatar">{u.name[0]}</span>
                  <span>
                    <strong>{u.name}</strong>
                    <small>@{u.username}</small>
                  </span>
                </span>
                <Badge>{u.active ? "Aktif" : "Nonaktif"}</Badge>
              </div>
              <div className="user-card-bottom">
                <span>
                  <small>Role</small>
                  <strong>{u.role}</strong>
                </span>
                <button
                  className="icon-button"
                  aria-label={`Ubah akun ${u.name}`}
                  onClick={() => edit(u)}
                >
                  <Icon name="edit" size={17} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <p className="field-hint users-note">
        Akun demo tidak memiliki kata sandi. Mekanik dan pelanggan bukan
        pengguna login. Keamanan akses nyata harus diterapkan pada API.
      </p>
      {open && (
        <FormModal
          title={editing ? "Ubah akses pengguna" : "Pengguna demo baru"}
          onClose={() => setOpen(false)}
          onSubmit={(data) => {
            run({
              type: "user",
              value: {
                id: editing?.id || uid(),
                name: String(data.get("name")),
                username: String(data.get("username")),
                role,
                active: data.get("active") === "on",
                permissions,
              },
            });
            notify("Pengguna demo tersimpan.");
          }}
        >
          <Field
            label="Nama"
            name="name"
            defaultValue={editing?.name}
            required
            maxLength={100}
          />
          <Field
            label="Nama pengguna"
            name="username"
            defaultValue={editing?.username}
            required
            pattern="[a-zA-Z0-9._-]{3,40}"
          />
          <Select
            label="Role"
            value={role}
            onChange={(v) => setRole(v as Role)}
          >
            {roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
          <label className="checkbox-label">
            <input
              type="checkbox"
              name="active"
              defaultChecked={editing?.active ?? true}
            />
            Akun aktif
          </label>
          <details className="details">
            <summary>Izin individual</summary>
            <div className="checkboxes vertical">
              {permissionOptions.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={permissions.includes(p.id)}
                    onChange={(e) =>
                      setPermissions(
                        e.target.checked
                          ? [...permissions, p.id]
                          : permissions.filter((x) => x !== p.id),
                      )
                    }
                  />
                  {p.label}
                </label>
              ))}
            </div>
          </details>
          <p className="notice">
            Perubahan role dan izin dicatat pada audit. Menonaktifkan akun tidak
            menghapus histori.
          </p>
        </FormModal>
      )}
    </Page>
  );
}
export function MasterData() {
  const { state, run, notify } = useStore();
  const owner = useCan("settings");
  const [tab, setTab] = useState("services");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Service | NamedRecord | null>(null);
  const [type, setType] = useState<Service["type"]>("Internal");
  if (!owner) return <Empty title="Master data hanya untuk owner" />;
  function edit(value: Service | NamedRecord | null) {
    setEditing(value);
    setType(value && "type" in value ? value.type : "Internal");
    setOpen(true);
  }
  return (
    <Page
      title="Master data"
      back="/pengaturan"
      action={
        <Button icon="plus" onClick={() => edit(null)}>
          Tambah{" "}
          {tab === "services"
            ? "jasa"
            : tab === "mechanics"
              ? "mekanik"
              : tab === "categories"
                ? "kategori"
                : "satuan"}
        </Button>
      }
    >
      <div className="master-tabs">
        <Tabs
          options={[
            { id: "services", label: "Jasa" },
            { id: "mechanics", label: "Mekanik / PIC" },
            { id: "categories", label: "Kategori" },
            { id: "units", label: "Satuan" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      <div className="master-overview">
        <div className="master-metric">
          <span>Jasa aktif</span>
          <strong>{state.services.filter((s) => s.active).length}</strong>
          <small>dari {state.services.length} jasa</small>
        </div>
        <div className="master-metric">
          <span>Mekanik aktif</span>
          <strong>{state.mechanics.filter((m) => m.active).length}</strong>
          <small>dari {state.mechanics.length} mekanik</small>
        </div>
        <div className="master-metric">
          <span>Kategori & satuan</span>
          <strong>
            {state.categories.length + state.units.length}
          </strong>
          <small>pilihan master tersedia</small>
        </div>
      </div>
      <Panel className="master-panel">
        {tab === "services" ? (
          <>
            <div className="table-wrap">
              <table className="master-table">
                <thead>
                  <tr>
                    <th>Jasa</th>
                    <th>Tipe</th>
                    <th>Harga jual</th>
                    <th>Modal vendor</th>
                    <th>Status</th>
                    <th scope="col">
                      <span className="sr-only">Tindakan</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state.services.map((s) => (
                    <tr key={s.id}>
                      <td className="master-name-cell">
                        <strong>{s.name}</strong>
                      </td>
                      <td className="master-type-cell">{s.type}</td>
                      <td className="master-amount-cell">{money(s.price)}</td>
                      <td className="master-amount-cell">
                        {s.type === "Vendor Luar" ? money(s.cost) : "Tidak berlaku"}
                      </td>
                      <td className="master-status-cell">
                        <Badge>{s.active ? "Aktif" : "Nonaktif"}</Badge>
                      </td>
                      <td className="master-action-cell">
                        <button
                          className="icon-button"
                          onClick={() => edit(s)}
                          aria-label={`Ubah jasa ${s.name}`}
                        >
                          <Icon name="edit" size={17} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-master">
              {state.services.map((s) => (
                <div className="master-card" key={s.id}>
                  <div className="master-card-top">
                    <span className="master-card-id">
                      <strong>{s.name}</strong>
                      <small>{s.type}</small>
                    </span>
                    <Badge>{s.active ? "Aktif" : "Nonaktif"}</Badge>
                  </div>
                  <div className="master-card-bottom">
                    <span>
                      <small>Harga jual</small>
                      <strong>{money(s.price)}</strong>
                    </span>
                    <button
                      className="icon-button"
                      onClick={() => edit(s)}
                      aria-label={`Ubah jasa ${s.name}`}
                    >
                      <Icon name="edit" size={17} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : tab === "mechanics" ? (
          <>
            {state.mechanics.map((m) => (
              <div className="list-row mechanic-row" key={m.id}>
                <span className="user-cell">
                  <span className="avatar">{m.name[0]}</span>
                  <span>
                    <strong>{m.name}</strong>
                    <small>Referensi pekerjaan · tanpa akun login</small>
                  </span>
                </span>
                <Badge>{m.active ? "Aktif" : "Nonaktif"}</Badge>
                <button
                  className="icon-button"
                  onClick={() => edit(m)}
                  aria-label={`Ubah mekanik ${m.name}`}
                >
                  <Icon name="edit" size={17} />
                </button>
              </div>
            ))}
          </>
        ) : (
          <div className="tag-list master-tags">
            {state[tab === "categories" ? "categories" : "units"].map((s) => (
              <span key={s} className="master-tag">
                {s}
              </span>
            ))}
          </div>
        )}
      </Panel>
      {open && (
        <FormModal
          title={editing ? "Ubah master data" : "Tambah master data"}
          onClose={() => setOpen(false)}
          onSubmit={(data) => {
            const name = String(data.get("name"));
            if (tab === "services")
              run({
                type: "service",
                value: {
                  id: editing?.id || uid(),
                  name,
                  type,
                  price: Number(data.get("price")),
                  cost: type === "Vendor Luar" ? Number(data.get("cost")) : 0,
                  active: data.get("active") === "on",
                },
              });
            else if (tab === "mechanics")
              run({
                type: "mechanic",
                value: {
                  id: editing?.id || uid(),
                  name,
                  active: data.get("active") === "on",
                },
              });
            else
              run({
                type: "master",
                kind: tab === "categories" ? "categories" : "units",
                value: name,
              });
            notify("Master data tersimpan.");
          }}
        >
          <Field
            label="Nama"
            name="name"
            defaultValue={editing?.name}
            required
            maxLength={150}
          />
          {tab === "services" && (
            <>
              <Select
                label="Tipe jasa"
                value={type}
                onChange={(v) => setType(v as Service["type"])}
              >
                <option>Internal</option>
                <option>Vendor Luar</option>
              </Select>
              <Field
                label="Harga standar (Rp)"
                name="price"
                type="number"
                min={0}
                step={1}
                defaultValue={editing && "price" in editing ? editing.price : 0}
                required
              />
              {type === "Vendor Luar" && (
                <Field
                  label="Harga modal vendor (Rp)"
                  name="cost"
                  type="number"
                  min={0}
                  step={1}
                  defaultValue={editing && "cost" in editing ? editing.cost : 0}
                  required
                />
              )}
            </>
          )}
          {["services", "mechanics"].includes(tab) && (
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="active"
                defaultChecked={editing?.active ?? true}
              />
              Aktif
            </label>
          )}
          <p className="field-hint">
            Master yang sudah dipakai dinonaktifkan, bukan dihapus dari histori.
          </p>
        </FormModal>
      )}
    </Page>
  );
}
export function SystemStates() {
  const [tab, setTab] = useState("empty");
  const [dialog, setDialog] = useState(false);
  const activeLabel =
    tab === "empty"
      ? "Kosong"
      : tab === "loading"
        ? "Memuat"
        : tab === "offline"
          ? "Offline"
          : tab === "denied"
            ? "Akses"
            : "Validasi";
  const activeIcon =
    tab === "denied"
      ? "shield"
      : tab === "empty"
        ? "check"
        : tab === "loading"
          ? "refresh"
          : "alert";
  return (
    <Page
      title="Status sistem"
      subtitle="Contoh state antarmuka untuk implementasi dan pengujian."
      back="/pengaturan"
    >
      <div className="state-tabs">
        <Tabs
          options={[
            { id: "empty", label: "Kosong" },
            { id: "loading", label: "Memuat" },
            { id: "offline", label: "Offline" },
            { id: "denied", label: "Akses" },
            { id: "error", label: "Validasi" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      <div className="state-heading">
        <span>Pratinjau aktif</span>
        <Badge>{activeLabel}</Badge>
      </div>
      <Panel className="state-panel">
        <div className="state-preview">
          <span className="state-preview-icon">
            <Icon name={activeIcon} size={28} />
          </span>
          {tab === "empty" && (
            <Empty
              title="Belum ada work order"
              description="Mulai dengan menerima motor pelanggan."
              action={<LinkButton to="/bengkel/baru">Terima motor</LinkButton>}
            />
          )}
          {tab === "loading" && (
            <div
              className="skeleton-stack"
              aria-label="Contoh memuat data"
              role="status"
            >
              <span>Contoh memuat data…</span>
              {[1, 2, 3, 4].map((i) => (
                <div className="skeleton" key={i} />
              ))}
            </div>
          )}
          {tab === "offline" && (
            <Empty
              title="Koneksi terputus"
              description="Formulir tetap tersedia. Transaksi tidak dikirim saat offline."
              action={
                <Button
                  variant="secondary"
                  onClick={() => setTab("empty")}
                  icon="refresh"
                >
                  Coba lagi (contoh)
                </Button>
              }
            />
          )}
          {tab === "denied" && (
            <Empty
              title="Akses dibatasi"
              description="Gunakan akun dengan izin sesuai tugas."
              action={<LinkButton to="/lainnya">Kembali ke menu</LinkButton>}
            />
          )}
          {tab === "error" && (
            <div className="narrow">
              <Field
                label="Jumlah pemakaian"
                defaultValue={5}
                type="number"
                aria-invalid="true"
              />
              <p className="notice error" role="alert">
                Jumlah melebihi stok. Tersedia 4 botol.
              </p>
              <Button variant="secondary" onClick={() => setDialog(true)}>
                Contoh konfirmasi keluar
              </Button>
            </div>
          )}
        </div>
      </Panel>
      {dialog && (
        <FormModal
          title="Perubahan belum disimpan"
          onClose={() => setDialog(false)}
          submit="Simpan draft (contoh)"
          onSubmit={() => setDialog(false)}
        >
          <p>
            Simpan draft sebelum meninggalkan halaman. Contoh ini tidak mengubah
            data.
          </p>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setDialog(false)}
          >
            Tetap keluar tanpa menyimpan
          </Button>
        </FormModal>
      )}
    </Page>
  );
}
