import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, Icon, LinkButton, Page, Panel } from "../components/ui.tsx";
import { money } from "../lib/domain.ts";
import { WorkshopSummary } from "./WorkshopSummary.tsx";
import type { Summary } from "./WorkshopSummary.tsx";

export type Account = { name: string; role: string; canWork: boolean; canReceive: boolean };
export type Session = { csrf: string; user: Account | null };
type Entry = { id: number; name: string };
type Item = Entry & { code: string; kind: "part" | "service"; unit: string; balance: number; price?: number; average_cost?: number };
type Vehicle = { id: number; model: string; plate: string | null; customer_id: number };
type Catalog = { catalog: Item[]; customers: Entry[]; vehicles: Vehicle[]; suppliers: Entry[] };
type Receipt = { id: number; reference: string; supplier: string; finalized_at: string | null };
type Work = {
  id: number; number: string; status: string; model: string; plate: string | null;
  customer: string; version: number; complaint: string;
};
type WorkLine = { id: number; catalog_id: number; kind: Item["kind"]; name: string; quantity: number; price: number };
type WorkDetail = Work & {
  inspection: string | null; mechanic: string | null; cancel_reason: string | null;
  lines: WorkLine[]; total: number;
  photos: { id: number; kind: string }[];
  approval: { name: string; decision: string } | null;
  invoice: { number: string; received: number; total: number; reference: string | null; method: "tunai" | "transfer"; cashier: string; paid_at: string } | null;
};
type Send = <T>(url: string, data?: object | FormData) => Promise<T>;
type Action = (callback: () => Promise<void>) => void;

const emptyCatalog: Catalog = { catalog: [], customers: [], vehicles: [], suppliers: [] };
const api = "/pilot/api/";
const unavailable = "Server Garasi Hobby belum dapat dihubungi. Coba lagi setelah server berjalan.";
export class SessionExpired extends Error {}

export async function request<T>(path: string, method = "GET", csrf = "", data?: object | FormData, signal?: AbortSignal): Promise<T> {
  const json = data !== undefined && !(data instanceof FormData);
  const response = await fetch(api + path, {
    method,
    signal,
    headers: {
      Accept: "application/json",
      ...(csrf ? { "X-CSRF-TOKEN": csrf } : {}),
      ...(json ? { "Content-Type": "application/json" } : {}),
    },
    body: json ? JSON.stringify(data) : data as FormData | undefined,
  }).catch(() => { throw new Error(unavailable); });
  const result = await response.json().catch(() => null);
  if (response.status === 419 || response.status === 401) {
    throw new SessionExpired("Sesi berakhir. Silakan masuk kembali.");
  }
  if (!response.ok || result === null) {
    const detail = response.status >= 500 || !result
      ? unavailable
      : response.status === 429
        ? "Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi."
        : Object.values(result.errors ?? {}).flat()[0] ?? result.message ?? "Permintaan tidak berhasil.";
    throw new Error(String(detail));
  }
  return result as T;
}

function text(form: FormData, field: string) {
  return String(form.get(field) ?? "").trim();
}

function Form({ title, label, disabled, children, submit, danger = false }: {
  title?: string; label: string; disabled: boolean; children: ReactNode; submit: (data: FormData, form: HTMLFormElement) => void;
  danger?: boolean;
}) {
  return (
    <form className="panel ops-form" onSubmit={(event) => {
      event.preventDefault();
      if (!disabled) submit(new FormData(event.currentTarget), event.currentTarget);
    }}>
      {title && <h2>{title}</h2>}
      <fieldset disabled={disabled}>
        {children}
        <Button type="submit" variant={danger ? "danger" : "primary"}>{label}</Button>
      </fieldset>
    </form>
  );
}

function Pick({ label, name, children, value }: { label: string; name: string; children: ReactNode; value?: string | number }) {
  return (
    <label className="field">
      <span>{label} <span className="required" aria-hidden="true">*</span></span>
      <select name={name} required defaultValue={value ?? ""}>
        <option value="" disabled>Pilih {label.toLowerCase()}</option>
        {children}
      </select>
    </label>
  );
}

function Entries({ entries }: { entries: Entry[] }) {
  return entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>);
}

function RecordLabel({ icon, name, detail }: { icon: string; name: string; detail?: string }) {
  return <div className="ops-record">
    <span className="ops-record-icon"><Icon name={icon} size={18} /></span>
    <div><strong>{name}</strong>{detail && <small>{detail}</small>}</div>
  </div>;
}

function useCommandKey() {
  const key = useRef("");
  return {
    current: () => key.current || (key.current = crypto.randomUUID()),
    clear: () => { key.current = ""; },
  };
}

export type Section = "ringkasan" | "bengkel" | "showroom" | "stok" | "penerimaan" | "pelanggan" | "supplier" | "katalog" | "akun-staf";
export const sections: Record<Section, { label: string; icon: string; hint: string; allowed: (account: Account) => boolean }> = {
  ringkasan: { label: "Ringkasan", icon: "grid", hint: "Status servis, stok suku cadang, dan draf penerimaan.", allowed: (account) => account.role === "owner" },
  bengkel: { label: "Bengkel", icon: "wrench", hint: "Penerimaan motor, estimasi servis, dan serah terima.", allowed: (account) => account.canWork },
  showroom: { label: "Showroom", icon: "motor", hint: "Katalog motor dan harga jual Garasi Hobby.", allowed: (account) => account.role === "owner" },
  stok: { label: "Stok", icon: "box", hint: "Saldo suku cadang yang tersedia untuk servis.", allowed: () => true },
  penerimaan: { label: "Barang masuk", icon: "receive", hint: "Simpan draft dan finalisasi penerimaan untuk menambah stok.", allowed: (account) => account.canReceive },
  pelanggan: { label: "Pelanggan", icon: "users", hint: "Kelola pelanggan dan motor yang masuk bengkel.", allowed: (account) => account.canWork },
  supplier: { label: "Pemasok", icon: "truck", hint: "Pemasok untuk penerimaan suku cadang.", allowed: (account) => account.canReceive },
  katalog: { label: "Katalog", icon: "edit", hint: "Barang dan jasa untuk estimasi dan penerimaan.", allowed: (account) => account.role === "owner" },
  "akun-staf": { label: "Akun Staf", icon: "shield", hint: "Atur akses masuk untuk staf bengkel dan gudang.", allowed: (account) => account.role === "owner" },
};

export function Operations({ session, account, section, onExpired }: {
  session: Session; account: Account; section: Exclude<Section, "akun-staf" | "showroom">; onExpired: () => void;
}) {
  const [catalog, setCatalog] = useState(emptyCatalog);
  const [ready, setReady] = useState(false);
  const [works, setWorks] = useState<Work[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [summary, setSummary] = useState<{ data: Summary; fetchedAt: number }>();
  const [draftForm, resetDraftForm] = useState(0);
  const [detail, setDetail] = useState<WorkDetail>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const running = useRef(false);
  const workKey = useCommandKey();
  const receiptKey = useCommandKey();

  const action: Action = (callback) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNote("");
    void callback().catch((problem: Error) => {
      if (problem instanceof SessionExpired) onExpired();
      else setError(problem.message);
    }).finally(() => {
      running.current = false;
      setBusy(false);
    });
  };

  async function refresh(work?: number, signal?: AbortSignal) {
    const get = <T,>(path: string) => request<T>(path, "GET", "", undefined, signal);
    if (section === "ringkasan") {
      const data = await get<Summary>("summary");
      if (!signal?.aborted) {
        setSummary({ data, fetchedAt: Date.now() });
        setReady(true);
      }
      return;
    }
    const [nextCatalog, nextWorks, nextReceipts, nextWork] = await Promise.all([
      get<Catalog>("catalog"),
      section === "bengkel" ? get<Work[]>("work-orders") : [],
      section === "penerimaan" ? get<Receipt[]>("receipts") : [],
      work ? get<WorkDetail>("work-orders/" + work) : undefined,
    ]);
    if (signal?.aborted) return;
    setCatalog(nextCatalog);
    setWorks(nextWorks);
    setReceipts(nextReceipts);
    setDetail(nextWork);
    setReady(true);
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(undefined, controller.signal).catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setError(problem.message);
    });
    return () => controller.abort();
  }, [section, onExpired]);

  const send: Send = (path, data) => request(path, "POST", session.csrf, data);
  const reload = (work = detail?.id) => refresh(work);
  const create = (path: string, data: object, form: HTMLFormElement) => action(async () => {
    await send(path, data);
    form.reset();
    setNote("Data tersimpan.");
    await reload();
  });

  if (section === "ringkasan") {
    return <WorkshopSummary data={summary?.data} fetchedAt={summary?.fetchedAt} busy={busy || (!ready && !error)} error={error}
      reload={() => action(() => reload())} />;
  }

  return (
    <Page title={detail?.number ?? sections[section].label} icon={sections[section].icon}
      subtitle={detail ? `${detail.model} · ${detail.customer}` : sections[section].hint}
      action={(ready || error) && <Button icon="refresh" variant="secondary" disabled={busy} onClick={() => action(() => reload())}>Muat ulang</Button>}>
      <ErrorMessage error={error} />
      {note && <p className="notice success" role="status">{note}</p>}
      {!ready && !error && <p role="status">Memuat data…</p>}
      {ready && <>
        {section === "pelanggan" && <div className="ops-grid">
          <Panel title="Pelanggan dan motor">
            {!catalog.customers.length ? <Empty title="Belum ada pelanggan" description="Tambahkan pelanggan sebelum mendaftarkan motor untuk servis." /> :
              catalog.customers.map((customer) => {
                const vehicles = catalog.vehicles.filter((vehicle) => vehicle.customer_id === customer.id);
                return <div key={customer.id} className="ops-row ops-customer-row">
                  <RecordLabel icon="users" name={customer.name} detail={vehicles.length ? undefined : "Belum ada motor"} />
                  {vehicles.length > 0 && <ul className="ops-vehicles">
                    {vehicles.map((vehicle) => <li key={vehicle.id}><Icon name="motor" size={16} />
                      <span>{vehicle.model}</span>{vehicle.plate && <span className="ops-plate">{vehicle.plate}</span>}
                    </li>)}
                  </ul>}
                </div>;
              })}
          </Panel>
          <div>
            <Form title="Pelanggan" label="Tambah pelanggan" disabled={busy} submit={(d, form) => create("customers", { name: text(d, "name"), phone: text(d, "phone") }, form)}>
              <Field name="name" label="Nama pelanggan" required maxLength={120} />
              <Field name="phone" label="Telepon" maxLength={32} />
            </Form>
            {catalog.customers.length > 0 ? <Form title="Motor" label="Tambah motor" disabled={busy} submit={(d, form) => create("vehicles", {
              customer_id: Number(d.get("customer_id")), model: text(d, "model"), plate: text(d, "plate"), frame: text(d, "frame"), engine: text(d, "engine"),
            }, form)}>
              <Pick name="customer_id" label="Pelanggan"><Entries entries={catalog.customers} /></Pick>
              <Field name="model" label="Model motor" required maxLength={120} />
              <Field name="plate" label="Nomor polisi" maxLength={20} />
              <Field name="frame" label="Nomor rangka" maxLength={40} />
              <Field name="engine" label="Nomor mesin" maxLength={40} />
            </Form> : null}
          </div>
        </div>}
        {section === "supplier" && <div className="ops-grid">
          <Panel title="Daftar pemasok">
            {catalog.suppliers.length ? <ul className="ops-list">{catalog.suppliers.map((supplier) => <li className="ops-row" key={supplier.id}>
              <RecordLabel icon="truck" name={supplier.name} />
            </li>)}</ul> :
              <Empty title="Belum ada pemasok" description="Pemasok diperlukan untuk membuat draft penerimaan." />}
          </Panel>
          {account.role === "owner" && <Form title="Pemasok baru" label="Tambah pemasok" disabled={busy} submit={(d, form) => create("suppliers", { name: text(d, "name") }, form)}>
            <Field name="name" label="Nama pemasok" maxLength={120} required />
          </Form>}
        </div>}
        {section === "katalog" && <div className="ops-grid">
          <Panel title="Barang dan jasa">
            {catalog.catalog.length ? catalog.catalog.map((item) => <div className="ops-row" key={item.id}>
              <RecordLabel icon={item.kind === "part" ? "box" : "wrench"} name={item.name} detail={item.code} />
              <span className="ops-category">{item.kind === "part" ? "Suku cadang" : "Jasa"}</span>
              {item.price !== undefined && <strong className="money">{money(item.price)}</strong>}
            </div>) : <Empty title="Katalog masih kosong" description="Tambahkan barang atau jasa untuk dipakai saat membuat estimasi." />}
          </Panel>
          <Form title="Barang atau jasa baru" label="Tambah ke katalog" disabled={busy} submit={(d, form) => create("items", {
            code: text(d, "code"), name: text(d, "name"), kind: text(d, "kind"), unit: text(d, "unit"), price: Number(d.get("price")),
          }, form)}>
            <Pick name="kind" label="Jenis"><option value="part">Suku cadang</option><option value="service">Jasa</option></Pick>
            <Field name="code" label="Kode" maxLength={32} required />
            <Field name="name" label="Nama barang atau jasa" maxLength={120} required />
            <Field name="unit" label="Satuan" maxLength={24} required />
            <Field name="price" label="Harga jual (Rp)" type="number" min="0" max="100000000" required />
          </Form>
        </div>}
        {section === "stok" && <Panel title="Saldo suku cadang">
          {catalog.catalog.some((item) => item.kind === "part") ? catalog.catalog.filter((item) => item.kind === "part").map((item) =>
            <div className="ops-row" key={item.id}>
              <RecordLabel icon="box" name={item.name} detail={item.code} />
              <div className="ops-stock-balance">
                <strong>{item.balance} <span>{item.unit}</span></strong>
                {item.average_cost !== undefined && <small>Modal rata-rata {money(item.average_cost)}</small>}
              </div>
              <Badge>{item.balance === 0 ? "Habis" : "Tersedia"}</Badge>
            </div>) : <Empty title="Belum ada suku cadang" description="Suku cadang muncul setelah ditambahkan ke katalog."
              action={account.role === "owner" && <LinkButton to="/katalog" secondary>Buka katalog</LinkButton>} />}
        </Panel>}
        {section === "penerimaan" && <div className="ops-grid">
            <ReceiptForm key={draftForm} catalog={catalog} busy={busy} save={(supplierId, reference, lines) => action(async () => {
              await send("receipts", { request_id: receiptKey.current(), supplier_id: supplierId, reference, lines });
              receiptKey.clear();
              resetDraftForm((key) => key + 1);
              await reload();
              setNote("Draft tersimpan. Finalisasi untuk menambah stok.");
            })} />
            <section className="panel ops-panel">
              <h2>Penerimaan terakhir</h2>
              {!receipts.length && <Empty title="Belum ada penerimaan" description="Penerimaan yang disimpan akan muncul di sini." />}
              {receipts.map((receipt) => <div className="ops-row" key={receipt.id}>
                <RecordLabel icon="receipt" name={receipt.reference} detail={receipt.supplier} />
                <Badge>{receipt.finalized_at ? "Final" : "Draf"}</Badge>
                {!receipt.finalized_at && <Button disabled={busy} onClick={() => action(async () => {
                  await send("receipts/" + receipt.id + "/finalize", {});
                  await reload();
                  setNote("Penerimaan final. Saldo telah diperbarui.");
                })}>Finalisasi</Button>}
              </div>)}
            </section>
        </div>}
        {section === "bengkel" && <>
          {!detail ? <div className="ops-grid ops-workbench">
            {catalog.vehicles.length > 0 ? <Form title="Terima motor" label="Buat WO" disabled={busy} submit={(d) => action(async () => {
              const work = await send<{ id: number }>("work-orders", {
                request_id: workKey.current(), vehicle_id: Number(d.get("vehicle_id")), complaint: text(d, "complaint"),
              });
              await reload(work.id);
              workKey.clear();
            })}>
              <Pick name="vehicle_id" label="Motor">
                {catalog.vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.model} {vehicle.plate} · {catalog.customers.find((customer) => customer.id === vehicle.customer_id)?.name}
                </option>)}
              </Pick>
              <Field name="complaint" label="Keluhan" maxLength={1500} required />
            </Form> : <Panel title="Daftarkan motor terlebih dahulu">
              <p>Motor harus terhubung ke pelanggan sebelum bisa dibuatkan perintah kerja.</p>
              <LinkButton to="/pelanggan" secondary>Kelola pelanggan dan motor</LinkButton>
            </Panel>}
            <section className="panel ops-panel workshop-orders">
              <h2>Perintah kerja terbaru</h2>
              {!works.length && <Empty title="Belum ada perintah kerja" description="Perintah kerja yang dibuat akan muncul di sini." />}
              {works.map((work) => <div className="ops-row" key={work.id}>
                <RecordLabel icon="motor" name={work.number} detail={`${work.model} · ${work.customer}`} />
                <Badge>{work.status}</Badge>
                <Button variant="secondary" disabled={busy} aria-label={`Buka ${work.number}`} onClick={() => action(() => reload(work.id))}>Buka</Button>
              </div>)}
            </section>
          </div> : <WorkPanel detail={detail} catalog={catalog} busy={busy} canReverse={account.role === "owner"}
            close={() => setDetail(undefined)} run={(path, data) => action(async () => {
              const response = await send<{ shortages?: string[] }>("work-orders/" + detail.id + "/" + path, data);
              await reload(detail.id);
              setNote(response.shortages?.length ? "Stok kurang: " + response.shortages.join(", ") : "WO diperbarui.");
            })}
            upload={(kind, file) => action(async () => {
              const form = new FormData();
              form.set("kind", kind);
              form.set("photo", await compress(file), "kondisi.jpg");
              await send("work-orders/" + detail.id + "/photos", form);
              await reload(detail.id);
              setNote("Foto kondisi tersimpan.");
            })} />}
        </>}
      </>}
    </Page>
  );
}

function ReceiptForm({ catalog, busy, save }: {
  catalog: Catalog; busy: boolean;
  save: (supplierId: number, reference: string, lines: object[]) => void;
}) {
  const [rows, setRows] = useState(1);
  const parts = catalog.catalog.filter((item) => item.kind === "part");
  if (!parts.length || !catalog.suppliers.length) return <Panel title="Siapkan data penerimaan">
    <p>Draft memerlukan minimal satu pemasok dan satu suku cadang di katalog.</p>
  </Panel>;
  return <Form title="Draft penerimaan" label="Simpan draft" disabled={busy} submit={(d) =>
    save(Number(d.get("supplier_id")), text(d, "reference"), Array.from({ length: rows }, (_, i) => ({
      catalog_id: Number(d.get("item" + i)), quantity: Number(d.get("quantity" + i)),
      units_per_package: Number(d.get("ratio" + i)), package_cost: Number(d.get("cost" + i)),
    })))}>
    <Pick name="supplier_id" label="Pemasok"><Entries entries={catalog.suppliers} /></Pick>
    <Field name="reference" label="Referensi pemasok" maxLength={80} required />
    {Array.from({ length: rows }, (_, i) => <div className="ops-line" key={i}>
      <Pick name={"item" + i} label={"Barang " + (i + 1)}><Entries entries={parts} /></Pick>
      <Field name={"quantity" + i} label="Jumlah kemasan" type="number" min="1" max="10000" required />
      <Field name={"ratio" + i} label="Unit per kemasan" type="number" min="1" max="10000" defaultValue="1" required />
      <Field name={"cost" + i} label="Modal per kemasan (Rp)" type="number" min="0" max="100000000" required />
    </div>)}
    <RowButtons rows={rows} limit={parts.length} setRows={setRows} />
  </Form>;
}

function RowButtons({ rows, limit, setRows }: { rows: number; limit: number; setRows: (rows: number) => void }) {
  return <div className="ops-toolbar">
    {rows < Math.min(limit, 50) && <Button type="button" variant="secondary" onClick={() => setRows(rows + 1)}>Tambah baris</Button>}
    {rows > 1 && <Button type="button" variant="ghost" onClick={() => setRows(rows - 1)}>Hapus baris terakhir</Button>}
  </div>;
}

async function compress(file: File) {
  if (file.size > 5 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("Gunakan foto JPEG, PNG, atau WebP berukuran maksimal 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(ratio * image.width));
    canvas.height = Math.max(1, Math.round(ratio * image.height));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Foto gagal diproses.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error("Foto gagal dikompresi.")), "image/jpeg", 0.82));
  } finally {
    image.close();
  }
}

type WorkPanelProps = {
  detail: WorkDetail; catalog: Catalog; busy: boolean; canReverse: boolean; close: () => void;
  run: (path: string, data: object) => void; upload: (kind: string, file: File) => void;
};

function WorkPanel({ detail, catalog, busy, canReverse, run, upload, close }: WorkPanelProps) {
  const open = ["Inspeksi", "Menunggu Persetujuan", "Menunggu Barang", "Dikerjakan"].includes(detail.status);
  const approved = detail.approval?.decision === "disetujui";
  const version = { version: detail.version };
  return <>
    <section className="panel ops-work-detail" aria-label="Keluhan servis">
      <div>
        <h2>Keluhan servis</h2>
        <p>{detail.complaint}</p>
        {detail.cancel_reason && <p>Alasan batal: {detail.cancel_reason}</p>}
      </div>
      <div className="ops-work-detail-actions">
        <Badge>{detail.status}</Badge>
        <Button variant="secondary" icon="back" disabled={busy} onClick={close}>Semua WO</Button>
      </div>
    </section>
    <div className="ops-grid">
      {open && <>
        <EstimateForm key={detail.id + "/" + detail.version} detail={detail} catalog={catalog} busy={busy} run={run} />
        <section className="panel ops-panel">
          <h2>Foto kondisi awal</h2>
          {["umum", "masalah"].map((kind) => {
            const photo = detail.photos.find((entry) => entry.kind === kind);
            return photo ? <p key={kind}><a href={api + "work-orders/" + detail.id + "/photos/" + photo.id}>Lihat foto {kind}</a></p> :
              <Field key={kind} label={"Unggah foto " + kind} type="file" accept="image/jpeg,image/png,image/webp"
                disabled={busy} onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) upload(kind, file);
                }} />;
          })}
        </section>
        {detail.version > 0 && !detail.approval && <Form title="Keputusan estimasi" label="Catat keputusan" disabled={busy}
          submit={(d) => run("approval", { ...version, name: text(d, "name"), decision: text(d, "decision"), method: text(d, "method") })}>
          <p>Estimasi v{detail.version} · {money(detail.total)}</p>
          <Field name="name" label="Nama pemberi persetujuan" required maxLength={120} />
          <Pick name="method" label="Metode konfirmasi">
            <option value="langsung">Langsung</option><option value="telepon">Telepon</option><option value="whatsapp">WhatsApp</option>
          </Pick>
          <Pick name="decision" label="Keputusan"><option value="disetujui">Disetujui</option><option value="ditolak">Ditolak</option></Pick>
        </Form>}
        {detail.approval && <section className="panel ops-panel">
          <h2>Pengerjaan</h2>
          <p>Estimasi v{detail.version} {detail.approval.decision} oleh {detail.approval.name} · {money(detail.total)}</p>
          {approved && <Button disabled={busy || detail.photos.length < 2} onClick={() => run("issue", version)}>
            {detail.lines.some((line) => line.kind === "part") ? "Konfirmasi ambil barang dan kerjakan" : "Mulai pengerjaan"}
          </Button>}
          {detail.status === "Dikerjakan" && <Form label="Tandai Siap Diambil" disabled={busy} submit={() => run("finish", { ...version, actual_confirmed: true })}>
            <label><input type="checkbox" required /> Pekerjaan dan jumlah aktual sesuai estimasi terakhir yang disetujui.</label>
          </Form>}
        </section>}
        <Form title="Pembatalan WO" label="Batalkan WO" disabled={busy} danger
          submit={(d) => run("cancel", { reason: text(d, "reason"), returned: d.has("returned") })}>
          <Field name="reason" label="Alasan pembatalan" maxLength={1200} required />
          {canReverse && <label><input type="checkbox" name="returned" /> Semua barang yang sudah keluar telah dikembalikan.</label>}
        </Form>
      </>}
      {detail.status === "Siap Diambil" && !detail.invoice && <Form title="Pembayaran manual" label="Catat pelunasan" disabled={busy}
        submit={(d) => run("pay", { ...version, method: text(d, "method"), received: Number(d.get("received")), reference: text(d, "reference") })}>
        <p>Total {money(detail.total)}</p>
        <Pick name="method" label="Metode pembayaran"><option value="tunai">Tunai</option><option value="transfer">Transfer bank</option></Pick>
        <Field name="received" label="Jumlah diterima (Rp)" type="number" min="0" defaultValue={detail.total} required />
        <Field name="reference" label="Referensi (wajib untuk transfer)" maxLength={80} />
        <label><input type="checkbox" required /> Saya sudah memverifikasi uang diterima.</label>
      </Form>}
      {detail.invoice && <section className="panel ops-panel ops-print-card">
        <Invoice work={detail} />
        <div className="ops-toolbar">
          <Button variant="secondary" onClick={() => {
            document.body.classList.add("ops-print");
            try { window.print(); } finally { document.body.classList.remove("ops-print"); }
          }}>Cetak / Simpan PDF</Button>
          {detail.status === "Siap Diambil" && <Button disabled={busy} onClick={() => run("handover", {})}>Catat serah terima</Button>}
        </div>
      </section>}
    </div>
  </>;
}

function EstimateForm({ detail, catalog, busy, run }: Pick<WorkPanelProps, "detail" | "catalog" | "busy" | "run">) {
  const [rows, setRows] = useState(Math.max(1, detail.lines.length));
  return <Form title={detail.version ? "Revisi estimasi" : "Inspeksi dan estimasi"} label="Simpan estimasi" disabled={busy || !catalog.catalog.length} submit={(d) => run("estimate", {
    version: detail.version, inspection: text(d, "inspection"), mechanic: text(d, "mechanic"),
    lines: Array.from({ length: rows }, (_, i) => ({ catalog_id: Number(d.get("item" + i)), quantity: Number(d.get("quantity" + i)) })),
  })}>
    {!catalog.catalog.length && <p className="muted">Estimasi memerlukan barang atau jasa dari katalog.</p>}
    <Field name="inspection" label="Hasil inspeksi" maxLength={1500} defaultValue={detail.inspection ?? ""} required />
    <Field name="mechanic" label="Mekanik" maxLength={120} defaultValue={detail.mechanic ?? ""} required />
    {Array.from({ length: rows }, (_, i) => <div className="ops-line" key={i}>
      <Pick name={"item" + i} label={"Barang atau jasa " + (i + 1)} value={detail.lines[i]?.catalog_id}>
        {catalog.catalog.map((item) => <option key={item.id} value={item.id}>{item.name} · {money(item.price ?? 0)}</option>)}
      </Pick>
      <Field name={"quantity" + i} label="Jumlah" type="number" min="1" max="10000" defaultValue={detail.lines[i]?.quantity ?? 1} required />
    </div>)}
    <RowButtons rows={rows} limit={catalog.catalog.length} setRows={setRows} />
  </Form>;
}

function Invoice({ work }: { work: WorkDetail }) {
  const invoice = work.invoice;
  if (!invoice) return null;
  return <article className="ops-invoice">
    <h2>Garasi Hobby · Nota servis</h2>
    <p>{invoice.number} · {invoice.paid_at} WIB</p>
    <p>{work.customer} · {work.model} {work.plate} · {work.number}</p>
    <table>
      <thead><tr><th>Uraian</th><th>Jumlah</th><th>Harga</th><th>Subtotal</th></tr></thead>
      <tbody>{work.lines.map((line) => <tr key={line.id}>
        <td>{line.name}</td><td>{line.quantity}</td><td>{money(line.price)}</td><td>{money(line.price * line.quantity)}</td>
      </tr>)}</tbody>
    </table>
    <p>Total <strong>{money(invoice.total)}</strong></p>
    <p>{invoice.method === "tunai"
      ? "Tunai " + money(invoice.received) + " · Kembalian " + money(invoice.received - invoice.total)
      : "Transfer bank · " + invoice.reference}</p>
    <p>Petugas: {invoice.cashier}</p>
  </article>;
}
