import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { Badge, Button, Empty, Field, Icon, LinkButton, Modal, Page, Panel, Select, TextArea, go, useDraftGuard } from "../components/ui.tsx";
import { commandId, useCommandKey } from "../lib/commands.ts";
import { money } from "../lib/domain.ts";
import { RequestError, SessionExpired, request } from "./Operations.tsx";
import type { Account } from "./Operations.tsx";
import "../styles/work-orders.css";

const openStatuses = ["Inspeksi", "Menunggu Persetujuan", "Menunggu Barang", "Dikerjakan"];
const statuses = [...openStatuses, "Disetujui", "Ditolak", "Siap Diambil", "Selesai", "Dibatalkan"];
const photoKinds = { umum: "Gambaran umum", masalah: "Bagian bermasalah" };
const maxPayment = 50_000_000_000_000;

type PhotoKind = keyof typeof photoKinds;
type Work = { id: number; number: string; status: string; model: string; plate: string | null; customer: string; approval_decision?: string | null; queue_code?: string | null };
function workLabel(work: Work) {
  if (work.status !== "Menunggu Persetujuan") return work.status;
  if (work.approval_decision === "disetujui") return "Disetujui, belum dimulai";
  if (work.approval_decision === "ditolak") return "Estimasi ditolak";
  return work.status;
}
type Booking = {
  id: number; booking_number: string; queue_code: string | null; slot_date: string; slot_time: string;
  status: string; vehicle_id: number | null; arrived_at: string | null;
  plate: string; vehicle_model: string; vehicle_year: number | null; complaint: string;
  customer_name: string | null; customer_phone: string | null;
};
function bookingWhen(booking: Booking) {
  const date = new Date(`${booking.slot_date}T${booking.slot_time}:00`);
  return Number.isNaN(date.getTime())
    ? `${booking.slot_date} · ${booking.slot_time}`
    : `${date.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · ${booking.slot_time}`;
}
type Vehicle = { id: number; model: string; plate: string | null; customer: string };
type Item = { id: number; name: string; kind: "part" | "service"; price: number; code?: string };
type WorkLine = { id: number; catalog_id: number; kind: Item["kind"]; name: string; quantity: number; price: number };
type Issued = { catalog_id: number; name: string; quantity: number };
type WorkDetail = Work & {
  version: number; revision: number; complaint: string; estimate_adjustment_required: boolean;
  booking_number: string | null; queue_code: string | null;
  inspection: string | null; mechanic: string | null; cancel_reason: string | null;
  lines: WorkLine[]; issued: Issued[]; total: number;
  photos: { id: number; kind: PhotoKind }[];
  approval: { name: string; decision: string } | null;
  invoice: { number: string; received: number; total: number; reference: string | null; method: "tunai" | "transfer"; cashier: string; paid_at: string } | null;
};
type ResultPage<T> = { data: T[]; page: number; per_page: number; total: number; last_page: number };
type Filters = { q: string; status: string; page: number };
type Action = "estimate" | "approval" | "issue" | "finish" | "pay" | "handover" | "cancel" | "return" | "reopen" | `photos-${PhotoKind}`;
type ActionResult = { number?: string; shortages?: string[]; unchanged?: boolean };
type Run = (action: Action, payload: object | File, confirmation?: string) => Promise<boolean>;
type Problem = { message: string; fields: Record<string, string[]>; status: number };

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const vehicleLabel = (vehicle: Vehicle) => `${vehicle.model}${vehicle.plate ? " · " + vehicle.plate : ""} · ${vehicle.customer}`;
const itemLabel = (item: Item) => `${item.name}${item.code ? " · " + item.code : ""} · ${money(item.price)}`;
const resumableActions: Action[] = ["estimate", "approval", "issue", "finish", "pay", "handover", "cancel", "return", "reopen", "photos-umum", "photos-masalah"];
type ActionContext = { action: Action; revision: number; version: number };

// Keep just step/version metadata beside the opaque command key, never form values or photo data.
function useActionCommand(scope: string) {
  const key = useCommandKey(scope);
  const storage = `gh.work-attempt.v1:${scope}`;
  const [context, setContext] = useState<ActionContext>();
  function saved(): ActionContext | undefined {
    if (!key.pending()) return;
    if (context) return context;
    try {
      const entry = JSON.parse(sessionStorage.getItem(storage) ?? "null") as ActionContext | null;
      if (entry && resumableActions.includes(entry.action) && Number.isSafeInteger(entry.revision) && entry.revision > 0 &&
          Number.isSafeInteger(entry.version) && entry.version >= 0) return entry;
    } catch { /* Only the opaque ID can survive when storage is blocked. */ }
  }
  return {
    ...key, saved,
    remember(value: ActionContext) {
      setContext(value);
      try { sessionStorage.setItem(storage, JSON.stringify(value)); } catch { /* Keep in memory. */ }
    },
    clear() {
      key.clear();
      setContext(undefined);
      try { sessionStorage.removeItem(storage); } catch { /* Memory only. */ }
    },
  };
}

const uncertain = (status: number) => status === 0 || status >= 500 || (status >= 200 && status < 300);

function localProblem(message: string, fields: Problem["fields"] = {}): Problem {
  return { message, fields, status: 422 };
}

function toProblem(error: unknown): Problem {
  if (error instanceof RequestError) return { message: error.message, fields: error.errors, status: error.status };
  return { message: error instanceof Error ? error.message : "Tindakan tidak berhasil. Coba lagi.", fields: {}, status: 422 };
}

function useRead<T>(path: string, onExpired: () => void, delay = 0) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ path: string; attempt: number; data?: T; error?: string }>();
  const current = result?.path === path ? result : undefined;
  const loading = current?.attempt !== attempt;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void request<T>(path, "GET", "", undefined, controller.signal).then((data) => {
        if (!controller.signal.aborted) setResult({ path, attempt, data });
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof SessionExpired) onExpired();
        else setResult((previous) => ({ path, attempt, data: previous?.path === path ? previous.data : undefined, error: toProblem(error).message }));
      });
    }, delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [path, attempt, onExpired, delay]);
  return { data: current?.data, error: loading ? undefined : current?.error, loading, attempt, reload: () => setAttempt((n) => n + 1) };
}

function useMounted() {
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return mounted;
}

function usePicker<T>(group: "vehicles" | "catalog", onExpired: () => void) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const read = useRead<ResultPage<T>>(`catalog?${new URLSearchParams({ group, page: String(page), per_page: "20", q: q.trim() })}`, onExpired, 230);
  useEffect(() => {
    const last = read.data?.last_page;
    if (!read.loading && !read.error && last && page > last) setPage(last);
  }, [read.loading, read.error, read.data, page]);
  return { ...read, q, setSearch: (value: string) => { setQ(value); setPage(1); }, page, setPage };
}

type Picker = ReturnType<typeof usePicker<Vehicle | Item>>;
function PickerSearch({ picker, label }: { picker: Picker; label: string }) {
  return <div className="wo-picker" onKeyDown={(event) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "search") event.preventDefault();
  }}>
    <Input label={label} type="search" value={picker.q} onChange={(event) => picker.setSearch(event.target.value)} maxLength={100} />
    {picker.loading && <p className="wo-hint" role="status">Memuat pilihan…</p>}
    {picker.error && <div className="wo-picker-message"><p role="alert">{picker.error}</p>
      <Button type="button" variant="secondary" onClick={picker.reload}>Muat ulang pilihan</Button>
    </div>}
    {!picker.error && !picker.loading && picker.data?.data.length === 0 && <p className="wo-hint" role="status">
      {picker.q.trim() ? "Tidak ada pilihan yang cocok dengan pencarian." : "Belum ada pilihan yang terdaftar."}
    </p>}
    <Pagination data={picker.data} page={picker.page} loading={picker.loading || Boolean(picker.error)}
      label={`Halaman pilihan ${label.toLowerCase().replace("cari ", "")}`} change={picker.setPage} />
  </div>;
}

function Pagination({ data, page, loading, label, change }: {
  data?: ResultPage<unknown>; page: number; loading: boolean; label: string; change: (page: number) => void;
}) {
  if (page === 1 && (data?.last_page ?? 1) <= 1) return null;
  return <nav aria-label={label} className="wo-pagination">
    <Button type="button" variant="secondary" disabled={page <= 1} onClick={() => change(Math.min(page - 1, data?.last_page ?? page - 1))}>Sebelumnya</Button>
    <span role="status">{data ? `Halaman ${data.page} dari ${data.last_page}` : `Halaman ${page}`}</span>
    <Button type="button" variant="secondary" disabled={loading || !data || page >= data.last_page} onClick={() => change(page + 1)}>Berikutnya</Button>
  </nav>;
}

function Feedback({ problem, form }: { problem?: Problem; form?: { current: HTMLFormElement | null } }) {
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!problem) return;
    const names = Object.keys(problem.fields);
    const first = names.length === 1 ? form?.current?.elements.namedItem(names[0]) ?? alert.current?.parentElement?.querySelector('[aria-invalid="true"]') : undefined;
    if (first instanceof HTMLElement && !first.matches(":disabled")) first.focus();
    else alert.current?.focus();
  }, [problem, form]);
  if (!problem) return null;
  return <div className="notice error wo-feedback" role="alert" tabIndex={-1} ref={alert}>
    <span>{Object.keys(problem.fields).length > 1 ? "Periksa kembali isian yang ditandai." : problem.message}</span>
  </div>;
}

function WorkForm({ title, label, disabled, submitDisabled, saving, problem, children, submit, trackDraft = true, danger = false, secondary = false }: {
  title: string; label: string; disabled?: boolean; submitDisabled?: boolean; saving?: boolean; problem?: Problem; children?: ReactNode;
  submit: (data: FormData) => Promise<boolean>; trackDraft?: boolean; danger?: boolean; secondary?: boolean;
}) {
  const [dirty, setDirty] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useDraftGuard(dirty && trackDraft);
  return <form ref={form} className="panel ops-form wo-form" aria-busy={saving || undefined} onChange={(event) => {
    if (trackDraft && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) && event.target.name) setDirty(true);
  }} onSubmit={(event) => {
    event.preventDefault();
    if (disabled || submitDisabled) return;
    const element = event.currentTarget;
    void submit(new FormData(element)).then((saved) => {
      if (saved && trackDraft && element.isConnected) { element.reset(); setDirty(false); }
    });
  }}>
    <h2>{title}</h2>
    <Feedback problem={problem} form={form} />
    <fieldset disabled={disabled}>
      {children}
      <Button type="submit" disabled={submitDisabled} variant={danger ? "danger" : secondary ? "secondary" : "primary"}>{saving ? "Menyimpan…" : label}</Button>
    </fieldset>
  </form>;
}

type FieldError = { label: string; problem?: Problem };
function Input({ problem, ref, ...props }: InputHTMLAttributes<HTMLInputElement> & FieldError & { ref?: Ref<HTMLInputElement> }) {
  const input = { ...props, ref };
  return <Field {...input} error={problem?.fields[props.name ?? ""]?.[0]} />;
}
function Choice({ problem, children, onChange, ...props }: Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange"> & FieldError & { onChange?: (value: string) => void }) {
  return <Select {...props} onChange={onChange} error={problem?.fields[props.name ?? ""]?.[0]}>
    <option value="" disabled>Pilih {props.label.toLowerCase()}</option>
    {children}
  </Select>;
}
function Text({ problem, ...props }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange"> & FieldError & { onChange?: (value: string) => void }) {
  return <TextArea {...props} error={problem?.fields[props.name ?? ""]?.[0]} />;
}
function Check({ name, children, required, problem }: { name: string; children: ReactNode; required?: boolean; problem?: Problem }) {
  const id = useId();
  const error = problem?.fields[name]?.[0];
  return <div className="wo-check">
    <label htmlFor={id}>
      <input type="checkbox" id={id} name={name} required={required} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} />
      <span>{children}</span>
    </label>
    {error && <small className="wo-field-error" id={`${id}-error`}>{error}</small>}
  </div>;
}

export function WorkOrders({ csrf, account, onExpired, workId }: { csrf: string; account: Account; onExpired: () => void; workId?: string }) {
  const [filters, setFilters] = useState<Filters>({ q: "", status: "", page: 1 });
  const [created, setCreated] = useState<string>();
  const previousWorkId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!workId && previousWorkId.current) setCreated(undefined);
    previousWorkId.current = workId;
  }, [workId]);
  if (workId) return <WorkDetailPage key={`${account.id}:${workId}`} csrf={csrf} account={account} workId={workId} onExpired={onExpired} created={created === workId} />;
  return <WorkListPage key={account.id} csrf={csrf} account={account} onExpired={onExpired} filters={filters} setFilters={setFilters} openCreated={(id) => {
    setCreated(String(id));
    go(`/bengkel/${id}`, { discardDraft: true });
  }} />;
}

function WorkListPage({ csrf, account, onExpired, filters, setFilters, openCreated }: {
  csrf: string; account: Account; onExpired: () => void; filters: Filters; setFilters: (filters: Filters) => void; openCreated: (id: number) => void;
}) {
  const { q, status, page } = filters;
  const query = new URLSearchParams({ page: String(page), per_page: "20", q: q.trim() });
  if (status) query.set("status", status);
  const orders = useRead<ResultPage<Work>>(`work-orders?${query}`, onExpired, 230);
  const bookings = useRead<{ data: Booking[] }>("bookings", onExpired, 230);
  const vehicles = usePicker<Vehicle>("vehicles", onExpired);
  const [selected, setSelected] = useState<Vehicle>();
  const [problem, setProblem] = useState<Problem>();
  const [saving, setSaving] = useState(false);
  const [bookingBusy, setBookingBusy] = useState<number>();
  const [bookingProblem, setBookingProblem] = useState<string>();
  const running = useRef(false);
  const mounted = useMounted();
  const command = useCommandKey(`bengkel:${account.id}:create`);
  const [pending, setPending] = useState(command.pending);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const options = vehicles.data?.data ?? [];
  useEffect(() => {
    const last = orders.data?.last_page;
    if (!orders.loading && !orders.error && last && page > last) setFilters({ q, status, page: last });
  }, [orders.loading, orders.error, orders.data, q, status, page, setFilters]);

  async function create(form: FormData) {
    if (running.current) return false;
    const payload = { vehicle_id: Number(form.get("vehicle_id")), complaint: text(form, "complaint") };
    if (!Number.isSafeInteger(payload.vehicle_id) || payload.vehicle_id < 1 || !payload.complaint) {
      const fields: Problem["fields"] = {};
      if (!Number.isSafeInteger(payload.vehicle_id) || payload.vehicle_id < 1) fields.vehicle_id = ["Pilih motor yang akan diservis."];
      if (!payload.complaint) fields.complaint = ["Keluhan servis wajib diisi."];
      setProblem(localProblem(Object.values(fields)[0][0], fields));
      return false;
    }
    if (pending && !command.matches(payload) && !window.confirm("Permintaan sebelumnya belum terkonfirmasi. Periksa daftar WO dan lanjutkan hanya jika Anda memang ingin membuat WO baru dengan isian berbeda.")) return false;
    running.current = true;
    setSaving(true);
    setProblem(undefined);
    let sent = false;
    try {
      const requestId = command.current(payload);
      sent = true;
      const order = await request<{ id: number }>("work-orders", "POST", csrf, { ...payload, request_id: requestId });
      command.clear();
      if (mounted.current) openCreated(order.id);
      return true;
    } catch (error) {
      if (!mounted.current) return false;
      if (error instanceof SessionExpired) { onExpired(); return false; }
      const issue = toProblem(error);
      if (sent && uncertain(issue.status)) {
        setPending(true);
        orders.reload();
      } else if (!pending) command.clear();
      setProblem(issue);
      return false;
    } finally {
      running.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function createFromBooking(booking: Booking) {
    if (bookingBusy !== undefined || saving) return;
    if (!window.confirm(`Buat WO dari booking ${booking.booking_number}${booking.queue_code ? ` · ${booking.queue_code}` : ""}?\n\nMotor ${booking.plate} · ${booking.vehicle_model} akan masuk status Inspeksi.`)) return;
    setBookingBusy(booking.id);
    setBookingProblem(undefined);
    try {
      const order = await request<{ id: number }>(`bookings/${booking.id}/work-order`, "POST", csrf, { request_id: commandId() });
      if (mounted.current) openCreated(order.id);
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof SessionExpired) { onExpired(); return; }
      setBookingProblem(toProblem(error).message);
      bookings.reload();
    } finally {
      if (mounted.current) setBookingBusy(undefined);
    }
  }

  return <Page title="Bengkel" icon="wrench" subtitle="Penerimaan motor, estimasi servis, dan serah terima."
    action={<Button type="button" icon="refresh" variant="secondary" disabled={orders.loading || saving || bookingBusy !== undefined} onClick={() => { orders.reload(); bookings.reload(); }}>Muat ulang daftar</Button>}>
    <div className="ops-grid ops-workbench wo-frame">
      <WorkForm title="Terima motor" label="Buat WO" disabled={saving} submitDisabled={!selected && !options.length} saving={saving} problem={problem} submit={create}>
        {pending && <p className="notice" role="status">Hasil pembuatan sebelumnya belum pasti. Periksa daftar di samping atau di bawah ini. Untuk mengulang permintaan yang sama, pilih motor dan masukkan keluhan yang sama persis.</p>}
        <PickerSearch picker={vehicles} label="Cari motor atau pelanggan" />
        <Choice label="Motor" name="vehicle_id" value={selected?.id ?? ""} problem={problem} required
          onChange={(value) => setSelected(options.find((vehicle) => Number(vehicle.id) === Number(value)))}>
          {selected && !options.some((vehicle) => vehicle.id === selected.id) && <option value={selected.id}>{vehicleLabel(selected)} · ID {selected.id}</option>}
          {options.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicleLabel(vehicle)} · ID {vehicle.id}</option>)}
        </Choice>
        {!vehicles.loading && !vehicles.error && !vehicles.q.trim() && vehicles.data?.total === 0 && <p className="wo-hint"><a href="#/pelanggan">Daftarkan motor di menu Pelanggan</a> sebelum membuat WO.</p>}
        <Text label="Keluhan" name="complaint" maxLength={1500} problem={problem} required />
      </WorkForm>
      <section className="panel ops-panel workshop-orders" aria-labelledby="wo-list-heading">
        <h2 id="wo-list-heading" ref={listHeading} tabIndex={-1}>Perintah kerja</h2>
        <div className="wo-filters">
          <Input label="Cari WO, motor, atau pelanggan" type="search" maxLength={120} value={q} onChange={(event) => setFilters({ q: event.target.value, status, page: 1 })} />
          <Choice label="Status WO" value={status || "all"} onChange={(value) => setFilters({ q, status: value === "all" ? "" : value, page: 1 })}>
            <option value="all">Semua status</option>
            {statuses.map((value) => <option key={value} value={value}>{value}</option>)}
          </Choice>
        </div>
        <div className="wo-results">
          {orders.loading && <p role="status">Memuat perintah kerja…</p>}
          {orders.error && <p className="notice error" role="alert">{orders.error}</p>}
          {!orders.loading && !orders.error && orders.data && <>
            <p className="wo-hint" role="status">{orders.data.total} perintah kerja ditemukan.</p>
            {orders.data.data.length ? <ul className="ops-list">{orders.data.data.map((work) => <li key={work.id} className="ops-row">
              <div className="ops-record">
                <span className="ops-record-icon"><Icon name="motor" size={18} /></span>
                <div><strong>{work.number}</strong><small>{vehicleLabel(work)}{work.queue_code ? ` · Antrian ${work.queue_code}` : ""}</small></div>
              </div>
              <Badge>{workLabel(work)}</Badge>
              <a href={`#/bengkel/${work.id}`} aria-label={`Buka ${work.number}`} className="button secondary">Buka</a>
            </li>)}</ul> : <Empty title={q.trim() || status ? "Tidak ada WO yang cocok" : "Belum ada perintah kerja"}
              description={q.trim() || status ? "Ubah kata pencarian atau pilih status lain." : "WO yang dibuat akan muncul di sini."} />}
          </>}
        </div>
        <Pagination data={orders.data} page={page} loading={orders.loading || Boolean(orders.error)} label="Halaman perintah kerja" change={(next) => {
          setFilters({ q, status, page: next });
          listHeading.current?.focus();
        }} />
      </section>
    </div>
    <section className="panel ops-panel wo-bookings" aria-labelledby="booking-list-heading">
      <h2 id="booking-list-heading">Booking masuk</h2>
      <div className="wo-results">
        {bookingProblem && <p className="notice error" role="alert">{bookingProblem}</p>}
        {bookings.loading && <p role="status">Memuat booking…</p>}
        {bookings.error && <p className="notice error" role="alert">{bookings.error}</p>}
        {!bookings.loading && !bookings.error && bookings.data && <>
          <p className="wo-hint" role="status">{bookings.data.data.length} booking aktif.</p>
          {bookings.data.data.length ? <ul className="ops-list">{bookings.data.data.map((booking) => <li key={booking.id} className="ops-row">
            <div className="ops-record">
              <span className="ops-record-icon"><Icon name="clock" size={18} /></span>
              <div>
                <strong>{booking.booking_number}{booking.queue_code ? ` · ${booking.queue_code}` : ""}</strong>
                <small>{bookingWhen(booking)} · {booking.plate} · {booking.vehicle_model}</small>
                <small>{booking.customer_name ?? "Pelanggan"}{booking.customer_phone ? ` · ${booking.customer_phone}` : ""} · {booking.complaint}</small>
              </div>
            </div>
            <div className="wo-booking-actions">
              {booking.vehicle_id === null && <small className="wo-hint">Motor belum tertaut ke Garasi pelanggan.</small>}
              <Badge>{booking.status === "booked" ? "Booking" : booking.status}</Badge>
              <Button type="button" icon="plus" variant="secondary" disabled={bookingBusy !== undefined || saving || booking.vehicle_id === null} onClick={() => void createFromBooking(booking)}>
                {bookingBusy === booking.id ? "Membuat WO…" : "Buat WO"}
              </Button>
            </div>
          </li>)}</ul> : <Empty title="Belum ada booking masuk" description="Reservasi dari aplikasi pelanggan yang jadwalnya belum lewat akan muncul di sini." />}
        </>}
      </div>
    </section>
  </Page>;
}

const successMessages: Record<Action, string> = {
  estimate: "Estimasi tersimpan. Catat keputusan pelanggan untuk versi ini.",
  approval: "Keputusan pelanggan tersimpan.",
  issue: "Pemakaian stok dikonfirmasi. WO mulai dikerjakan.",
  finish: "Pekerjaan selesai. WO berstatus Siap Diambil.",
  pay: "Pelunasan tercatat.",
  handover: "Serah terima tercatat. WO selesai.",
  cancel: "WO dibatalkan. Riwayat tetap tersedia.",
  return: "Pengembalian barang tercatat. Periksa kembali estimasi sebelum melanjutkan.",
  reopen: "WO dibuka kembali. Periksa kembali estimasi sebelum melanjutkan.",
  "photos-umum": "Foto gambaran umum tersimpan.",
  "photos-masalah": "Foto bagian bermasalah tersimpan.",
};

function WorkDetailPage({ csrf, account, workId, onExpired, created }: {
  csrf: string; account: Account; workId: string; onExpired: () => void; created: boolean;
}) {
  const path = `work-orders/${encodeURIComponent(workId)}`;
  const read = useRead<WorkDetail>(path, onExpired);
  const detail = read.data;
  const [busy, setBusy] = useState<Action>();
  const [problem, setProblem] = useState<{ action: Action; detail: Problem }>();
  const [success, setSuccess] = useState<{ message: string; action: Action; shortages?: string[] }>();
  const [estimateDirty, setEstimateDirty] = useState(false);
  const [recheckAt, setRecheckAt] = useState<number>();
  const [conflict, setConflict] = useState(false);
  const command = useActionCommand(`bengkel:${account.id}:wo:${workId}`);
  const paymentKey = useActionCommand(`bengkel:${account.id}:payment:${workId}`);
  const [pendingCommand, setPendingCommand] = useState(command.pending);
  const [pendingPayment, setPendingPayment] = useState(paymentKey.pending);
  const running = useRef(false);
  const mounted = useMounted();
  const hasInvoice = Boolean(detail?.invoice);
  const pending = pendingCommand || (pendingPayment && !hasInvoice);
  const rechecked = recheckAt === read.attempt && !read.loading && !read.error;
  const blocked = Boolean(busy || read.loading || read.error || ((pending || conflict) && !rechecked));
  const errorFor = (action: Action) => problem?.action === action ? problem.detail : undefined;
  const notices = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hasInvoice && pendingPayment) {
      paymentKey.clear();
      setPendingPayment(false);
    }
  }, [hasInvoice, pendingPayment, paymentKey]);
  useEffect(() => {
    if (success || created) notices.current?.focus();
  }, [success, created]);

  function dismissPending() {
    if (!rechecked || !detail || running.current) return;
    if (pendingPayment) {
      if (detail.status === "Siap Diambil" || detail.invoice || !window.confirm("WO sudah berubah dan belum memiliki nota. Pastikan uang yang mungkin diterima sudah direkonsiliasi dengan Owner. Akhiri pemeriksaan tanpa menagih ulang?")) return;
      paymentKey.clear();
      setPendingPayment(false);
    } else if (!window.confirm("Sudah cocokkan status WO dengan barang dan pekerjaan aktual? Mengakhiri pemeriksaan tidak membatalkan tindakan yang sudah tersimpan.")) return;
    command.clear();
    setPendingCommand(false);
    setConflict(false);
    setProblem(undefined);
  }

  function reload() {
    if (running.current || (estimateDirty && !window.confirm("Estimasi belum disimpan. Memuat ulang dapat mengganti isian jika estimasi telah diubah di perangkat lain. Lanjutkan?"))) return;
    setRecheckAt(read.attempt + 1);
    read.reload();
  }

  const run: Run = async (action, data, confirmation) => {
    if (!detail || running.current || blocked) return false;
    const photo = data instanceof File;
    const key = action === "pay" ? paymentKey : command;
    const hadPending = action === "pay" ? pendingPayment : pendingCommand;
    const setPending = action === "pay" ? setPendingPayment : setPendingCommand;
    const payload = photo ? { kind: action.slice("photos-".length) } : data;
    const packetFor = (context: ActionContext) => ({
      ...payload, ...("version" in payload ? { version: context.version } : {}), revision: context.revision,
    });
    const fingerprintFor = (context: ActionContext) => ({
      action, ...packetFor(context), ...(photo ? { size: data.size, lastModified: data.lastModified } : {}),
    });
    const previous = key.saved();
    const replay = previous?.action === action && key.matches(fingerprintFor(previous));
    const context = replay ? previous : { action, revision: detail.revision, version: detail.version };
    if (hadPending && replay && action !== "return" && action !== "pay" && context.revision !== detail.revision) {
      setProblem({ action, detail: localProblem(`Permintaan lama berasal dari revisi ${context.revision}, sekarang revisi ${detail.revision}. Periksa hasilnya dan pilih Akhiri pemeriksaan sebelum membuat tindakan baru.`) });
      return false;
    }
    const retry = (hadPending && replay) ? `Ulangi permintaan dari revisi ${context.revision}. Jika sudah tersimpan, permintaan yang sama tidak dijalankan lagi.` : "";
    const warning = hadPending && !replay && action === "pay"
      ? "Pelunasan sebelumnya belum terkonfirmasi dan isian ini berbeda. Sesuaikan hanya berdasarkan bukti pembayaran. Jangan minta pembayaran baru." : "";
    if ((pendingPayment && !hasInvoice && action !== "pay") || (hadPending && !replay && action !== "pay")) {
      setProblem({ action, detail: localProblem(pendingPayment
        ? "Periksa dan selesaikan pencatatan pembayaran sebelum mengubah WO."
        : "Tindakan ini berbeda dari permintaan yang belum terkonfirmasi. Cocokkan status, lalu ulangi isian yang sama atau akhiri pemeriksaan terlebih dahulu.") });
      return false;
    }
    const check = [retry, warning, confirmation].filter(Boolean).join("\n\n");
    if (check && !window.confirm(check)) return false;
    running.current = true;
    setBusy(action);
    setProblem(undefined);
    setSuccess(undefined);
    let sent = false;
    try {
      const image = photo ? await compress(data) : undefined;
      const requestId = key.current(fingerprintFor(context));
      key.remember(context);
      let body: FormData | object;
      if (image) {
        const fields = new FormData();
        fields.set("kind", action.slice("photos-".length));
        fields.set("revision", String(context.revision));
        fields.set("request_id", requestId);
        fields.set("photo", image, "kondisi.jpg");
        body = fields;
      } else body = { ...packetFor(context), request_id: requestId };
      sent = true;
      const response = await request<ActionResult>(`${path}/${photo ? "photos" : action}`, "POST", csrf, body);
      key.clear();
      if (mounted.current) {
        setPending(false);
        setConflict(false);
        const shortages = response?.shortages;
        const message = response?.unchanged ? "Isi estimasi tetap sama. Versi dan persetujuan tidak berubah."
          : shortages?.length ? "WO menunggu barang. Tidak ada tambahan stok yang dikeluarkan."
          : action === "pay" && response?.number ? `Pelunasan tercatat. Nomor nota: ${response.number}.` : successMessages[action];
        setSuccess({ message, action, shortages });
        if (pendingPayment && action !== "pay") setRecheckAt(read.attempt + 1);
        read.reload();
      }
      return true;
    } catch (error) {
      if (!mounted.current) return false;
      if (error instanceof SessionExpired) { onExpired(); return false; }
      const issue = toProblem(error);
      if (sent && uncertain(issue.status)) {
        setPending(true);
        setRecheckAt(undefined);
      } else if (!hadPending) key.clear();
      if (issue.status === 409) {
        setConflict(true);
        setRecheckAt(undefined);
      }
      setProblem({ action, detail: issue });
      return false;
    } finally {
      running.current = false;
      if (mounted.current) setBusy(undefined);
    }
  };

  return <Page title={detail?.number ?? "Detail WO"} icon="wrench" subtitle={detail ? vehicleLabel(detail) : undefined}
    action={<Button type="button" icon="refresh" variant="secondary" disabled={Boolean(busy || read.loading)} onClick={reload}>Muat ulang WO</Button>}>
    <div className="wo-frame">
      {(created || success) && <div className={`notice${success?.shortages?.length ? "" : " success"}`} role="status" tabIndex={-1} ref={notices}>
        {success?.message ?? "WO berhasil dibuat."}
        {success?.shortages?.length && <> Barang kurang: {success.shortages.join(", ")}.</>}
      </div>}
      {read.error && <p className="notice error" role="alert">
        {created || success ? "Data sudah disimpan, tetapi tampilan WO belum dapat diperbarui. " : ""}
        {read.error} Gunakan Muat ulang WO untuk memeriksa status terbaru.
      </p>}
      {read.loading && <p className="wo-hint" role="status">{detail ? "Memperbarui WO…" : "Memuat detail WO…"}</p>}
      {!detail && <LinkButton secondary to="/bengkel" icon="back">Semua WO</LinkButton>}
      {detail && <>
        <section className="panel ops-work-detail" aria-label="Keluhan servis">
          <div><h2>Keluhan servis</h2><p>{detail.complaint}</p>
            {detail.booking_number && <p>Dari booking <strong>{detail.booking_number}</strong>{detail.queue_code ? ` · Antrian ${detail.queue_code}` : ""}</p>}
            {detail.cancel_reason && <p>Alasan batal: {detail.cancel_reason}</p>}
          </div>
          <div className="ops-work-detail-actions"><Badge>{workLabel(detail)}</Badge>
            <LinkButton secondary to="/bengkel" icon="back">Semua WO</LinkButton>
          </div>
        </section>
        {(pending || conflict) && <section className="panel wo-recheck" aria-label="Pemeriksaan status WO">
          <p className="notice" role="status">{pendingPayment && !hasInvoice
            ? rechecked
              ? "Nota belum terlihat pada pemeriksaan terakhir. Jika uang sudah diterima, cocokkan bukti dan ulangi pencatatan yang sama. Jangan minta pembayaran baru."
              : "Hasil pelunasan sebelumnya belum diketahui. Jangan minta pembayaran ulang. Periksa apakah nota sudah terbit."
            : rechecked
              ? "Status terbaru telah dimuat. Jika hasil sebelumnya belum terlihat, gunakan isian yang sama. Jika hasil sudah tercatat, akhiri pemeriksaan."
              : "Status WO perlu diperiksa sebelum tindakan lain. Periksa perubahan, lalu konfirmasi kembali tindakan Anda."}</p>
          {!rechecked && <Button type="button" variant="secondary" disabled={Boolean(busy || read.loading)} onClick={reload}>
            {pendingPayment && !hasInvoice ? "Periksa status pembayaran" : "Periksa status WO"}
          </Button>}
          {rechecked && ((pendingCommand && !pendingPayment) || (pendingPayment && detail.status !== "Siap Diambil" && !detail.invoice)) &&
            <Button type="button" variant="secondary" disabled={blocked} onClick={dismissPending}>Akhiri pemeriksaan</Button>}
          {rechecked && errorFor(problem?.action ?? "estimate")?.status === 409 && <p className="wo-hint">{problem?.detail.message}</p>}
        </section>}
        <WorkPanels detail={detail} account={account} onExpired={onExpired} blocked={blocked} busy={busy} run={run} errorFor={errorFor}
          retryingReturn={pendingCommand && command.saved()?.action === "return"} estimateDirty={estimateDirty} onEstimateDirty={setEstimateDirty} />
      </>}
    </div>
  </Page>;
}

function WorkPanels({ detail, account, onExpired, blocked, busy, run, errorFor, retryingReturn, estimateDirty, onEstimateDirty }: {
  retryingReturn: boolean;
  detail: WorkDetail; account: Account; onExpired: () => void; blocked: boolean; busy?: Action; run: Run;
  errorFor: (action: Action) => Problem | undefined; estimateDirty: boolean; onEstimateDirty: (dirty: boolean) => void;
}) {
  const owner = account.role === "owner";
  const open = openStatuses.includes(detail.status) && !detail.invoice;
  const unpaidReady = detail.status === "Siap Diambil" && !detail.invoice;
  const approved = detail.approval?.decision === "disetujui";
  const photosReady = detail.photos.some((photo) => photo.kind === "umum") && detail.photos.some((photo) => photo.kind === "masalah");
  const hasIssued = detail.issued.length > 0;
  const parts = detail.lines.filter((line) => line.kind === "part");
  const stockMatches = parts.length === detail.issued.length && parts.every((line) =>
    Number(detail.issued.find((item) => Number(item.catalog_id) === Number(line.catalog_id))?.quantity ?? 0) === Number(line.quantity));
  const adjustEstimate = detail.estimate_adjustment_required;
  const version = { version: detail.version };
  const forAction = (action: Action) => ({ problem: errorFor(action), saving: busy === action, disabled: blocked });
  const issuedText = hasIssued ? detail.issued.map((item) => `${item.name}: ${item.quantity}`).join("\n") : "Tidak ada barang keluar.";
  return <div className="ops-grid wo-detail-grid">
    {open && <EstimateForm key={detail.version} detail={detail} onExpired={onExpired} onDirty={onEstimateDirty}
      problem={errorFor("estimate")} busy={busy === "estimate"} disabled={blocked} run={run} />}
    <PhotoPanel detail={detail} open={open} disabled={blocked} busy={busy} run={run} errorFor={errorFor} />
    {detail.version > 0 && <Panel title="Estimasi tersimpan" className="wo-estimate-summary">
      {detail.inspection && <p>Inspeksi: {detail.inspection}</p>}
      {detail.mechanic && <p>Mekanik: {detail.mechanic}</p>}
      <p>Versi {detail.version} · <strong className="wo-money">{money(detail.total)}</strong></p>
      <ul className="wo-compact-list">
        {detail.lines.map((line) => <li key={line.id}>{line.name} · {line.quantity} × <span className="wo-money">{money(line.price)}</span></li>)}
      </ul>
      {detail.approval && <p>Keputusan: <Badge>{approved ? "Disetujui" : "Ditolak"}</Badge> oleh {detail.approval.name}</p>}
      {hasIssued && <><h3>Barang belum dikembalikan</h3><ul className="wo-compact-list">
        {detail.issued.map((item) => <li key={item.catalog_id}>{item.name} · {item.quantity}</li>)}
      </ul></>}
    </Panel>}
    {open && detail.status === "Menunggu Persetujuan" && detail.version > 0 && !detail.approval &&
      <WorkForm key={`approval:${detail.version}`} title="Keputusan estimasi" label="Catat keputusan" {...forAction("approval")} disabled={blocked || estimateDirty || adjustEstimate} secondary
        submit={(d) => {
          const name = text(d, "name");
          return run("approval", { ...version, name, method: text(d, "method"), decision: text(d, "decision") });
        }}>
        <p>Estimasi v{detail.version} · <strong className="wo-money">{money(detail.total)}</strong></p>
        <Input name="name" label="Nama pemberi persetujuan" problem={errorFor("approval")} required maxLength={120} />
        <Choice name="method" label="Metode konfirmasi" problem={errorFor("approval")} defaultValue="" required>
          <option value="langsung">Langsung</option><option value="telepon">Telepon</option><option value="whatsapp">WhatsApp</option>
        </Choice>
        <Choice name="decision" label="Keputusan" problem={errorFor("approval")} defaultValue="" required>
          <option value="disetujui">Disetujui</option><option value="ditolak">Ditolak</option>
        </Choice>
      </WorkForm>}
    {open && approved && (detail.status !== "Dikerjakan" || (!stockMatches && !adjustEstimate)) && <WorkForm title="Mulai pengerjaan" label={detail.status === "Menunggu Barang" ? "Periksa stok dan mulai" : "Konfirmasi mulai"}
      {...forAction("issue")} disabled={blocked || estimateDirty || !photosReady || adjustEstimate}
      submit={() => run("issue", version, `Mulai pengerjaan ${detail.number} berdasarkan estimasi versi ${detail.version}?\n\nBarang yang masih dibutuhkan akan dikeluarkan dari stok jika semuanya tersedia.`)}>
      {!photosReady && <p className="wo-hint">Unggah kedua foto kondisi awal sebelum mulai.</p>}
      {estimateDirty && <p className="wo-hint">Simpan atau buang perubahan estimasi sebelum mengeluarkan stok.</p>}
      {adjustEstimate && <p className="notice">Simpan revisi estimasi setelah pengembalian barang sebelum melanjutkan.</p>}
      {detail.status === "Menunggu Barang" && <p className="notice">Stok belum cukup saat diperiksa terakhir. Periksa kembali setelah barang tersedia atau revisi estimasi.</p>}
      <ul className="wo-compact-list">{parts.map((line) => {
        const remaining = Number(line.quantity) - Number(detail.issued.find((item) => Number(item.catalog_id) === Number(line.catalog_id))?.quantity ?? 0);
        return <li key={line.id}>{line.name}: {Math.max(0, remaining)} unit belum dikeluarkan</li>;
      })}</ul>
    </WorkForm>}
    {open && detail.status === "Dikerjakan" && <WorkForm title="Finalisasi pekerjaan" label="Tandai Siap Diambil" {...forAction("finish")}
      disabled={blocked || estimateDirty || !approved || !photosReady || !stockMatches || adjustEstimate} submit={() => run("finish", { ...version, actual_confirmed: true },
        `Tandai ${detail.number} Siap Diambil?\n\nEstimasi v${detail.version}: ${money(detail.total)}.\nBarang keluar:\n${issuedText}\n\nSetelah ini, pembukaan ulang atau pembatalan WO yang belum lunas hanya dapat dilakukan Owner.`)}>
      {estimateDirty && <p className="wo-hint">Simpan atau buang perubahan estimasi sebelum finalisasi.</p>}
      {(!approved || !photosReady) && <p className="wo-hint">Finalisasi memerlukan persetujuan pelanggan dan kedua foto kondisi awal.</p>}
      {(adjustEstimate || !stockMatches) && <p className="notice">Sesuaikan estimasi dengan jumlah barang aktual dan minta persetujuan pelanggan sebelum finalisasi.</p>}
      <p>Estimasi v{detail.version} · <strong className="wo-money">{money(detail.total)}</strong></p>
      <Check name="actual_confirmed" problem={errorFor("finish")} required>Pekerjaan dan jumlah aktual sesuai estimasi terakhir yang disetujui.</Check>
    </WorkForm>}
    {open && hasIssued && <ReturnForm detail={detail} retrying={retryingReturn} {...forAction("return")} run={run} />}
    {unpaidReady && <PaymentForm key={detail.version} detail={detail} {...forAction("pay")}
      disabled={blocked || adjustEstimate || !stockMatches || !approved || !photosReady}
      needsReview={adjustEstimate || !stockMatches || !approved || !photosReady} run={run} />}
    {unpaidReady && owner && <WorkForm title="Buka kembali WO" label="Buka kembali" {...forAction("reopen")} secondary
      submit={(d) => run("reopen", { reason: text(d, "reason") }, `Buka kembali ${detail.number} yang Siap Diambil dan belum lunas?\n\nPeriksa ulang pekerjaan dan estimasi sebelum menandainya Siap Diambil lagi.`)}>
      <Text name="reason" label="Alasan membuka kembali" maxLength={1200} problem={errorFor("reopen")} required />
    </WorkForm>}
    {(open || (unpaidReady && owner)) && <WorkForm title="Pembatalan WO" label="Batalkan WO" {...forAction("cancel")}
      disabled={blocked || estimateDirty || (hasIssued && !owner)} danger submit={(d) => run("cancel", {
        reason: text(d, "reason"), returned: d.has("returned"),
      }, `Batalkan ${detail.number} (${detail.status})?\n\n${hasIssued ? `Saldo barang berikut akan dikembalikan ke stok:\n${issuedText}` : "Tidak ada barang keluar yang perlu dikembalikan."}\n\nWO yang batal tidak bisa dibuka kembali.`)}>
      {estimateDirty && <p className="wo-hint">Buang perubahan estimasi sebelum membatalkan WO.</p>}
      {hasIssued && !owner && <p className="notice">Catat pengembalian barang yang masih keluar sebelum membatalkan WO, atau minta bantuan Owner.</p>}
      <Text name="reason" label="Alasan pembatalan" maxLength={1200} problem={errorFor("cancel")} required />
      {hasIssued && owner && <Check name="returned" problem={errorFor("cancel")} required>Semua barang yang masih keluar sudah dikembalikan secara fisik.</Check>}
    </WorkForm>}
    {detail.invoice && <section className="panel ops-print-card">
      <Invoice work={detail} invoice={detail.invoice} />
      <Feedback problem={errorFor("handover")} />
      <div className="ops-toolbar">
        <Button type="button" variant="secondary" onClick={() => window.print()}>Cetak / Simpan PDF</Button>
        {detail.status === "Siap Diambil" && <Button type="button" disabled={blocked} onClick={() => void run("handover", {},
          `Catat penyerahan ${detail.model} untuk ${detail.number}?\n\nPastikan motor sudah diserahkan kepada pelanggan. Setelah ini status WO menjadi Selesai.`)}>
          {busy === "handover" ? "Menyimpan…" : "Catat serah terima"}
        </Button>}
      </div>
    </section>}
  </div>;
}

function EstimateForm({ detail, onExpired, onDirty, problem, busy, disabled, run }: {
  detail: WorkDetail; onExpired: () => void; onDirty: (dirty: boolean) => void; problem?: Problem; busy: boolean; disabled: boolean; run: Run;
}) {
  const makeRows = () => detail.lines.length ? detail.lines.map((line) => ({
    item: { id: line.catalog_id, name: line.name, kind: line.kind, price: line.price } as Item, quantity: String(line.quantity),
  })) : [{ item: undefined, quantity: "1" }];
  const [rows, setRows] = useState<{ item?: Item; quantity: string }[]>(makeRows);
  const [inspection, setInspection] = useState(detail.inspection ?? "");
  const [mechanic, setMechanic] = useState(detail.mechanic ?? "");
  const [local, setLocal] = useState<Problem>();
  const current = estimateSignature(inspection, mechanic, rows);
  const [saved, setSaved] = useState(current);
  const dirty = saved !== current;
  const hasPendingCorrection = detail.estimate_adjustment_required;
  const catalog = usePicker<Item>("catalog", onExpired);
  const agreed = new Map(detail.lines.map((line) => [line.catalog_id, line]));
  const options = (catalog.data?.data ?? []).map((item) => {
    const saved = agreed.get(item.id);
    return saved ? { ...item, price: saved.price, kind: saved.kind, name: saved.name } : item;
  });
  const firstAdded = useRef<HTMLInputElement>(null);
  const added = useRef(false);
  useDraftGuard(dirty);
  useLayoutEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => {
    if (added.current) { firstAdded.current?.focus(); added.current = false; }
  }, [rows]);

  function update(index: number, next: { item?: Item; quantity: string }) {
    setLocal(undefined);
    setRows((current) => current.map((row, i) => i === index ? next : row));
  }

  async function save() {
    const draft = rows.map((row) => ({ catalog_id: row.item?.id ?? 0, quantity: Number(row.quantity) }));
    const fields: Problem["fields"] = {};
    const chosen = new Set<number>();
    if (!inspection.trim()) fields.inspection = ["Isi hasil inspeksi."];
    if (!mechanic.trim()) fields.mechanic = ["Isi nama mekanik."];
    draft.forEach((line, i) => {
      if (chosen.has(line.catalog_id)) fields[`lines.${i}.catalog_id`] = ["Pilih barang atau jasa yang belum ada di baris lain."];
      chosen.add(line.catalog_id);
      const issued = detail.issued.find((item) => Number(item.catalog_id) === Number(line.catalog_id));
      if (issued && line.quantity < issued.quantity) fields[`lines.${i}.quantity`] = [`Minimal ${issued.quantity} selama barang belum dikembalikan.`];
    });
    if (Object.keys(fields).length) {
      setLocal(localProblem(Object.values(fields)[0][0], fields));
      return false;
    }
    if (detail.issued.some((item) => !chosen.has(Number(item.catalog_id)))) {
      setLocal(localProblem("Barang yang masih keluar tidak boleh dihapus dari estimasi. Catat pengembaliannya terlebih dahulu."));
      return false;
    }
    setLocal(undefined);
    const committed = await run("estimate", { version: detail.version, inspection: inspection.trim(), mechanic: mechanic.trim(), lines: draft });
    if (committed) setSaved(estimateSignature(inspection, mechanic, rows));
    return committed;
  }

  return <WorkForm title={detail.version ? "Revisi estimasi" : "Inspeksi dan estimasi"} label="Simpan estimasi" disabled={disabled} saving={busy}
    problem={local ?? problem} submit={save} trackDraft={false}>
    {hasPendingCorrection && <p className="notice">Barang sudah dikembalikan. Sesuaikan jumlah barang dalam estimasi dengan pemakaian aktual.</p>}
    {dirty && <p className="wo-hint" role="status">Ada perubahan yang belum disimpan.</p>}
    <Text name="inspection" label="Hasil inspeksi" maxLength={1500} value={inspection} onChange={setInspection} problem={local ?? problem} required />
    <Input name="mechanic" label="Mekanik" maxLength={120} value={mechanic} onChange={(event) => setMechanic(event.target.value)} problem={local ?? problem} required />
    <PickerSearch picker={catalog} label="Cari barang atau jasa" />
    {rows.map((row, i) => <div className="ops-line wo-line" key={i}>
      <Choice label={`Barang atau jasa ${i + 1}`} name={`lines.${i}.catalog_id`} value={row.item?.id ?? ""} problem={local ?? problem} required
        onChange={(value) => update(i, { ...row, item: options.find((item) => Number(item.id) === Number(value)) })}>
        {row.item && !options.some((item) => item.id === row.item?.id) && <option value={row.item.id}>{itemLabel(row.item)}</option>}
        {options.map((item) => <option value={item.id} key={item.id}>{itemLabel(item)}</option>)}
      </Choice>
      <Input label={`Jumlah baris ${i + 1}`} name={`lines.${i}.quantity`} type="number" min="1" max="10000" value={row.quantity}
        ref={i === rows.length - 1 ? firstAdded : undefined} onChange={(event) => update(i, { ...row, quantity: event.target.value })} problem={local ?? problem} required />
    </div>)}
    <div className="ops-toolbar">
      {rows.length < 50 && <Button type="button" variant="secondary" onClick={() => {
        setRows([...rows, { quantity: "1" }]); added.current = true;
      }}>Tambah baris</Button>}
      {rows.length > 1 && <Button type="button" variant="ghost" onClick={() => { setLocal(undefined); setRows(rows.slice(0, -1)); }}>Hapus baris terakhir</Button>}
      {dirty && <Button type="button" variant="ghost" onClick={() => {
        setRows(makeRows()); setInspection(detail.inspection ?? ""); setMechanic(detail.mechanic ?? ""); setLocal(undefined);
      }}>Buang perubahan estimasi</Button>}
    </div>
  </WorkForm>;
}

function estimateSignature(inspection: string, mechanic: string, rows: { item?: Item; quantity: string }[]) {
  return JSON.stringify([inspection, mechanic, ...rows.map((row) => [row.item?.id, row.quantity])]);
}

function PhotoPanel({ detail, open, disabled, busy, run, errorFor }: {
  detail: WorkDetail; open: boolean; disabled: boolean; busy?: Action; run: Run; errorFor: (action: Action) => Problem | undefined;
}) {
  const [viewing, setViewing] = useState<WorkDetail["photos"][number]>();
  const [load, setLoad] = useState<"loading" | "loaded" | "error">("loading");
  return <Panel title="Foto kondisi awal" className="ops-panel wo-photos">
    {(Object.keys(photoKinds) as PhotoKind[]).map((kind) => {
      const photo = detail.photos.find((candidate) => candidate.kind === kind);
      const action = `photos-${kind}` as const;
      return <div key={kind} className="wo-photo-slot">
        <Feedback problem={errorFor(action)} />
        {photo ? <Button type="button" variant="secondary" onClick={() => { setLoad("loading"); setViewing(photo); }}>Lihat foto: {photoKinds[kind]}</Button>
          : open ? <Input label={`Unggah foto: ${photoKinds[kind]}`} name="photo" type="file" problem={errorFor(action)}
            accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void run(action, file);
            }} /> : <p className="wo-hint">{photoKinds[kind]}: belum ada foto.</p>}
        {busy === action && <p role="status" className="wo-hint">Menyimpan foto…</p>}
      </div>;
    })}
    {open && <p className="wo-hint">JPEG, PNG, atau WebP. Maksimal 5 MB per foto.</p>}
    {viewing && <Modal title={`Foto: ${photoKinds[viewing.kind]}`} onClose={() => setViewing(undefined)}>
      {load === "loading" && <p role="status">Memuat foto…</p>}
      {load === "error" ? <p className="notice error" role="alert">Foto tidak dapat dibuka. Periksa koneksi atau masuk kembali jika sesi sudah berakhir.</p> :
        <img className="wo-photo" src={`/pilot/api/work-orders/${detail.id}/photos/${viewing.id}`} alt={`Kondisi awal motor: ${photoKinds[viewing.kind].toLowerCase()}`}
          width="640" height="480" onLoad={() => setLoad("loaded")} onError={() => setLoad("error")} />}
    </Modal>}
  </Panel>;
}

async function compress(file: File): Promise<Blob> {
  const supported = ["image/jpeg", "image/png", "image/webp"].includes(file.type) || (!file.type && /\.(jpg|jpeg|png|webp)$/i.test(file.name));
  if (!file.size || file.size > 5 * 1024 * 1024 || !supported) throw new Error("Gunakan foto JPEG, PNG, atau WebP berukuran maksimal 5 MB.");
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("Foto tidak dapat dibaca. Pilih berkas gambar lain.");
  });
  try {
    const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(ratio * image.width));
    canvas.height = Math.max(1, Math.round(ratio * image.height));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Foto tidak dapat diproses.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Foto gagal dikompresi."));
    }, "image/jpeg", 0.82));
  } finally { image.close(); }
}

function ReturnForm({ detail, run, retrying, ...state }: { detail: WorkDetail; run: Run; retrying: boolean; problem?: Problem; saving?: boolean; disabled?: boolean }) {
  const [itemId, setItemId] = useState("");
  const selected = detail.issued.find((item) => String(item.catalog_id) === itemId);
  return <WorkForm title="Pengembalian barang" label="Catat pengembalian" {...state} secondary submit={async (form) => {
    const quantity = Number(form.get("quantity"));
    if (!selected) return false;
    const saved = await run("return", { catalog_id: selected.catalog_id, quantity, reason: text(form, "reason") },
      retrying ? `Cocokkan ulang permintaan ${quantity} unit ${selected.name} untuk ${detail.number}. Jangan catat pengembalian baru.`
        : `Kembalikan ${quantity} dari ${selected.quantity} unit ${selected.name} ke stok untuk ${detail.number}?\n\nPastikan jumlah fisik yang diterima sesuai.`);
    if (saved) setItemId("");
    return saved;
  }}>
    <p>Catat barang yang tidak jadi dipakai, lalu sesuaikan estimasi dengan jumlah aktual.</p>
    <Choice name="catalog_id" label="Barang keluar" value={selected?.catalog_id ?? ""} problem={state.problem} required onChange={setItemId}>
      {detail.issued.map((item) => <option key={item.catalog_id} value={item.catalog_id}>{item.name} · {item.quantity} unit keluar</option>)}
    </Choice>
    <Input name="quantity" label="Jumlah dikembalikan" type="number" min="1" max={retrying ? undefined : selected?.quantity} defaultValue="1" problem={state.problem} required />
    <Text name="reason" label="Alasan pengembalian" maxLength={1200} problem={state.problem} required />
  </WorkForm>;
}

function PaymentForm({ detail, run, needsReview, ...state }: { detail: WorkDetail; run: Run; needsReview: boolean; problem?: Problem; saving?: boolean; disabled?: boolean }) {
  const [method, setMethod] = useState("");
  const [received, setReceived] = useState(String(detail.total));
  const [local, setLocal] = useState<Problem>();
  const amount = Number(received);
  const total = Number(detail.total);
  const cash = method === "tunai";
  const change = cash && received !== "" && Number.isSafeInteger(amount) && amount >= total && amount <= maxPayment ? amount - total : undefined;
  const problem = local ?? state.problem;
  return <WorkForm title="Pembayaran manual" label="Catat pelunasan" {...state} problem={problem} submit={(form) => {
    const reference = cash ? "" : text(form, "reference");
    if ((cash && amount < total) || (!cash && amount !== total) || !Number.isSafeInteger(amount) || amount > maxPayment) {
      const error = cash ? "Jumlah tunai harus menutup total tagihan." : "Jumlah transfer harus sama persis dengan total tagihan.";
      setLocal(localProblem(error, { received: [error] }));
      return Promise.resolve(false);
    }
    if (!cash && !reference) {
      const error = "Isi referensi yang tertera pada bukti transfer.";
      setLocal(localProblem(error, { reference: [error] }));
      return Promise.resolve(false);
    }
    setLocal(undefined);
    return run("pay", { version: detail.version, method, received: amount, reference },
      `Catat pelunasan ${detail.number}?\n\nTagihan: ${money(total)}\nMetode: ${cash ? "Tunai" : "Transfer bank"}\nDiterima: ${money(amount)}\n${cash ? `Kembalian: ${money(amount - total)}` : `Referensi: ${reference}`}\n\nPembayaran yang tercatat tidak bisa diubah dari WO.`);
  }}>
    <p>Total tagihan <strong className="wo-money">{money(total)}</strong></p>
    {needsReview && <p className="notice">Jangan terima pembayaran. Minta Owner memeriksa estimasi, stok aktual, persetujuan, dan foto WO ini.</p>}
    <Choice name="method" label="Metode pembayaran" value={method} problem={problem} required onChange={(value) => { setMethod(value); setLocal(undefined); }}>
      <option value="tunai">Tunai</option><option value="transfer">Transfer bank</option>
    </Choice>
    <Input name="received" label="Jumlah diterima (Rp)" type="number" min="0" max={maxPayment} step="1" value={received} problem={problem} required
      onChange={(event) => { setReceived(event.target.value); setLocal(undefined); }} />
    {method === "transfer" && <Input name="reference" label="Referensi transfer" maxLength={80} problem={problem} required onChange={() => setLocal(undefined)} />}
    {change !== undefined && <p>Kembalian <strong className="wo-money">{money(change)}</strong></p>}
    <Check name="payment_verified" required>Saya sudah memeriksa bahwa uang diterima sesuai metode dan nominal di atas.</Check>
  </WorkForm>;
}

function Invoice({ work, invoice }: { work: WorkDetail; invoice: NonNullable<WorkDetail["invoice"]> }) {
  return <article className="ops-invoice" aria-label="Nota servis">
    <h2>Garasi Hobby · Nota servis</h2>
    <p>{invoice.number} · {invoice.paid_at} WIB</p>
    <p>{work.customer} · {work.model}{work.plate ? " " + work.plate : ""} · {work.number}</p>
    <table>
      <caption className="sr-only">Rincian biaya servis {work.number}</caption>
      <thead><tr><th scope="col">Uraian</th><th className="wo-invoice-wide" scope="col">Jumlah</th><th className="wo-invoice-wide" scope="col">Harga</th><th scope="col">Subtotal</th></tr></thead>
      <tbody>{work.lines.map((line) => <tr key={line.id}>
        <td>{line.name}<small className="wo-invoice-mobile"><span>{line.quantity} ×</span> <span className="wo-money">{money(line.price)}</span></small></td>
        <td className="wo-invoice-wide">{line.quantity}</td><td className="wo-invoice-wide wo-money">{money(line.price)}</td>
        <td className="wo-money">{money(line.price * line.quantity)}</td>
      </tr>)}</tbody>
    </table>
    <dl className="wo-invoice-totals">
      <div><dt>Total</dt><dd><strong className="wo-money">{money(invoice.total)}</strong></dd></div>
      {invoice.method === "tunai" ? <>
        <div><dt>Tunai diterima</dt><dd className="wo-money">{money(invoice.received)}</dd></div>
        <div><dt>Kembalian</dt><dd className="wo-money">{money(invoice.received - invoice.total)}</dd></div>
      </> : <div><dt>Transfer bank</dt><dd>{invoice.reference}</dd></div>}
      <div><dt>Petugas</dt><dd>{invoice.cashier}</dd></div>
    </dl>
  </article>;
}
