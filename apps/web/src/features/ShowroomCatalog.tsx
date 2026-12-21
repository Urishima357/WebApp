import { useEffect, useRef, useState } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, FormModal, Icon, LinkButton, Page, Panel, Select, TextArea, go, href } from "../components/ui.tsx";
import { useCommandKey } from "../lib/commands.ts";
import { money } from "../lib/domain.ts";
import { request, RequestError, SessionExpired } from "./Operations.tsx";
import "../styles/showroom-catalog.css";

const statusLabels = { draft: "Draf", available: "Tersedia", reserved: "Dipesan", sold: "Terjual", archived: "Diarsipkan" };
type Status = keyof typeof statusLabels;
const catalogStatuses: Status[] = ["draft", "available", "archived"];
const photos = {
  front: { field: "photo", flag: "has_photo", label: "Depan" },
  right: { field: "photo_right", flag: "has_photo_right", label: "Samping kanan" },
  left: { field: "photo_left", flag: "has_photo_left", label: "Samping kiri" },
} as const;
type Side = keyof typeof photos;
const angles: Side[] = ["front", "right", "left"];
type Unit = {
  id: number; brand: string; model: string; year: number; color: string; odometer: number;
  price: number; status: Status; revision: number; inventory_code: string | null;
  has_photo: boolean; has_photo_right: boolean; has_photo_left: boolean;
};
type Detail = Unit & { condition_notes: string; replayed_request?: boolean };
type Filters = { q: string; brand: string; status: string; sort: string; page: number };
type Listing = { data: Unit[]; brands: string[]; page: number; total: number; last_page: number };
type CatalogProps = { csrf: string; accountId: number; id?: string; onExpired: () => void };
const initialFilters: Filters = { q: "", brand: "", status: "", sort: "recent", page: 1 };
const formatNumber = new Intl.NumberFormat("id-ID");
const unitName = (unit: Unit) => `${unit.brand} ${unit.model}`;
const unitRoute = (id: number) => `/showroom/${id}`;
const locked = (unit: Unit) => !catalogStatuses.includes(unit.status);

function canLoadPhoto(unit: Unit, side: Side) {
  return unit[photos[side].flag];
}

function UnitPhoto({ unit, side = "front", priority = false, allowRetry = false }: { unit: Unit; side?: Side; priority?: boolean; allowRetry?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = canLoadPhoto(unit, side)
    ? `/pilot/api/showroom/${unit.id}/photo${side === "front" ? "" : `/${side}`}?revision=${unit.revision}` : undefined;
  return <div className="showroom-photo">
    {src && !failed ? <img src={src} alt={`Foto ${photos[side].label.toLowerCase()} ${unitName(unit)}`}
      width={640} height={480} loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"} onError={() => setFailed(true)} /> : <div className="showroom-photo-empty">
      <Icon name="motor" size={44} />
      <span>{failed ? "Foto gagal dimuat" : "Foto unit belum tersedia"}</span>
      {failed && allowRetry && <Button type="button" variant="secondary" onClick={() => setFailed(false)}>Muat ulang foto</Button>}
    </div>}
  </div>;
}

function useShowroomRead<T>(path: string, onExpired: () => void, delay = 0) {
  const [view, setView] = useState<{ path: string; data?: T; error?: string; missing?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const expired = useRef(onExpired);
  useEffect(() => { expired.current = onExpired; }, [onExpired]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void request<T>(path, "GET", "", undefined, controller.signal).then(
        (data) => { if (!controller.signal.aborted) setView({ path, data }); },
        (problem: unknown) => {
          if (controller.signal.aborted) return;
          if (problem instanceof SessionExpired) expired.current();
          else setView({ path, error: problem instanceof Error ? problem.message : "Data belum dapat dimuat.",
            missing: problem instanceof RequestError && problem.status === 404 });
        },
      );
    }, delay);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, attempt, delay]);
  return {
    current: view?.path === path ? view : undefined,
    previous: view?.data,
    retry: () => { setView(undefined); setAttempt((n) => n + 1); },
    accept: (data: T) => setView({ path, data }),
  };
}

export function ShowroomCatalog(props: CatalogProps) {
  const [filters, setFilters] = useState(initialFilters);
  return props.id ? <UnitDetail key={props.id} {...props} id={props.id} /> : <UnitListing {...props} filters={filters} setFilters={setFilters} />;
}

function UnitListing({ csrf, accountId, onExpired, filters, setFilters }: CatalogProps & { filters: Filters; setFilters: (filters: Filters) => void }) {
  const [editor, setEditor] = useState(false);
  const params = new URLSearchParams({ page: String(filters.page), per_page: "20", sort: filters.sort });
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.brand) params.set("brand", filters.brand);
  if (filters.status) params.set("status", filters.status);
  const { current, previous, retry } = useShowroomRead<Listing>(`showroom?${params}`, onExpired, 250);
  const listing = current?.data;
  const brands = listing?.brands ?? previous?.brands ?? [];
  const change = (field: "q" | "brand" | "status" | "sort", value: string) => setFilters({ ...filters, [field]: value, page: 1 });
  const filtered = !!(filters.q.trim() || filters.status || filters.brand);
  const results = useRef<HTMLParagraphElement>(null);
  const focusResults = useRef(false);
  useEffect(() => {
    if (listing && filters.page > listing.last_page) setFilters({ ...filters, page: listing.last_page });
    else if (focusResults.current) {
      results.current?.focus();
      focusResults.current = false;
    }
  }, [current, listing, filters, setFilters]);

  return <Page title="Showroom" icon="motor" subtitle="Katalog internal motor dan harga jual. Status dicatat manual oleh Owner."
    action={<Button type="button" icon="plus" onClick={() => setEditor(true)}>Tambah unit</Button>}>
    <div className="panel showroom-toolbar">
      <Field label="Cari motor" type="search" value={filters.q} maxLength={100} autoComplete="off"
        placeholder="Kode, merek, model, tahun, warna, atau harga" onChange={(event) => change("q", event.target.value)} />
      <Select label="Merek" value={filters.brand} onChange={(value) => change("brand", value)}>
        <option value="">Semua merek</option>{brands.map((name) => <option key={name}>{name}</option>)}
        {filters.brand && !brands.includes(filters.brand) && <option>{filters.brand}</option>}
      </Select>
      <Select label="Status" value={filters.status} onChange={(value) => change("status", value)}>
        <option value="">Semua status</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      <Select label="Urutkan" value={filters.sort} onChange={(value) => change("sort", value)}>
        <option value="recent">Terbaru ditambahkan</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option>
      </Select>
    </div>
    <p ref={results} tabIndex={-1} className="showroom-results" role="status">{!current ? "Memuat katalog showroom…" : listing
      ? `${formatNumber.format(listing.total)} unit${listing.last_page > 1 ? ` · Halaman ${formatNumber.format(listing.page)} dari ${formatNumber.format(listing.last_page)}` : ""}`
      : "Katalog belum dapat dimuat."}</p>
    {current?.error && <Panel>
      <ErrorMessage error={current.error} />
      <Button type="button" variant="secondary" onClick={() => { focusResults.current = true; retry(); }}>Coba lagi</Button>
    </Panel>}
    {listing && (listing.data.length ? <div className="showroom-grid">{listing.data.map((unit, index) => <article className="showroom-card" key={unit.id}>
      <UnitPhoto key={unit.revision} unit={unit} priority={index === 0} />
      <div className="showroom-card-info">
        <div className="showroom-card-meta"><span>{unit.year} · {formatNumber.format(unit.odometer)} km</span><Badge>{statusLabels[unit.status]}</Badge></div>
        <h2><a className="showroom-detail-link" href={href(unitRoute(unit.id))}>{unitName(unit)}</a></h2>
        <p>{unit.color}{unit.inventory_code && ` · ${unit.inventory_code}`}</p>
        <strong className="showroom-card-price">{money(unit.price)}</strong>
      </div>
    </article>)}</div> : listing.page <= listing.last_page && <Panel title={filtered ? "Hasil pencarian" : "Katalog motor"}>
      {filtered ? <Empty title="Motor tidak ditemukan" description="Coba kata lain atau kosongkan filter."
        action={<Button type="button" variant="secondary" onClick={() => { focusResults.current = true; setFilters(initialFilters); }}>Reset pencarian</Button>} />
        : <Empty title="Belum ada unit showroom" description="Tambahkan unit beserta harga, kondisi, dan foto. Foto dapat dilengkapi setelah unit disimpan sebagai draf." />}
    </Panel>)}
    {listing && listing.last_page > 1 && <nav className="showroom-pagination" aria-label="Paginasi katalog showroom">
      <Button type="button" variant="secondary" disabled={listing.page <= 1}
        onClick={() => { focusResults.current = true; setFilters({ ...filters, page: filters.page - 1 }); }}>Sebelumnya</Button>
      <Button type="button" variant="secondary" disabled={listing.page >= listing.last_page}
        onClick={() => { focusResults.current = true; setFilters({ ...filters, page: filters.page + 1 }); }}>Berikutnya</Button>
    </nav>}
    {editor && <UnitEditor csrf={csrf} accountId={accountId} onClose={() => setEditor(false)}
      onSaved={(unit) => go(unitRoute(unit.id), { discardDraft: true })} />}
  </Page>;
}

function UnitDetail({ csrf, accountId, onExpired, id }: CatalogProps & { id: string }) {
  const { current, accept, retry } = useShowroomRead<Detail>(`showroom/${id}`, onExpired);
  const [editor, setEditor] = useState<Detail>();
  const [side, setSide] = useState<Side>("front");
  const [note, setNote] = useState("");
  const [actionError, setActionError] = useState("");
  const [sellOpen, setSellOpen] = useState(false);
  const [busyStatus, setBusyStatus] = useState(false);
  const focusResults = useRef(false);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!current || !focusResults.current) return;
    result.current?.focus();
    focusResults.current = false;
  }, [current]);
  const unit = current?.data;
  async function changeStatus(target: "available" | "reserved" | "sold") {
    if (!unit || busyStatus) return;
    setBusyStatus(true);
    setActionError("");
    setNote("");
    try {
      const row = await request<Detail>(`showroom/${unit.id}/status`, "POST", csrf, { status: target, revision: unit.revision });
      if (!row || row.id !== unit.id || !Number.isInteger(row.revision)) {
        throw new RequestError("Respons status tidak lengkap. Muat ulang halaman untuk melihat status terbaru.", 200);
      }
      accept(row);
      setSellOpen(false);
      setNote(target === "reserved" ? "Unit ditandai Dipesan."
        : target === "sold" ? "Unit ditandai Terjual." : "Reservasi dilepas. Unit kembali Tersedia.");
    } catch (problem) {
      if (problem instanceof SessionExpired) { onExpired(); return; }
      if (problem instanceof RequestError && problem.status === 409) retry();
      const message = problem instanceof Error ? problem.message : "Status belum dapat diubah.";
      setActionError(message);
      throw problem instanceof Error ? problem : new RequestError(message, 0);
    } finally {
      setBusyStatus(false);
    }
  }
  return <Page title={unit ? unitName(unit) : "Showroom"} icon="motor" back="/showroom" subtitle="Detail unit showroom"
    action={unit && <>
      {unit.status === "available" && <Button type="button" variant="secondary" disabled={busyStatus}
        onClick={() => { void changeStatus("reserved").catch(() => undefined); }}>Reservasi</Button>}
      {unit.status === "reserved" && <Button type="button" variant="secondary" disabled={busyStatus}
        onClick={() => { void changeStatus("available").catch(() => undefined); }}>Lepas reservasi</Button>}
      {(unit.status === "available" || unit.status === "reserved") && <Button type="button" disabled={busyStatus}
        onClick={() => { setActionError(""); setSellOpen(true); }}>Terjual</Button>}
      {!locked(unit) && <Button type="button" variant="secondary" icon="edit" onClick={() => setEditor(unit)}>Edit unit</Button>}
    </>}>
    <div className="showroom-detail-result" ref={result} tabIndex={-1}>
      {!current ? <Panel><p role="status">Memuat detail motor…</p></Panel> : current.missing ?
        <Panel title="Detail unit"><Empty title="Unit tidak ditemukan" action={<LinkButton to="/showroom" secondary>Kembali ke showroom</LinkButton>} /></Panel> :
        current.error ? <Panel><ErrorMessage error={current.error} />
          <Button type="button" variant="secondary" onClick={() => { focusResults.current = true; retry(); }}>Coba lagi</Button>
        </Panel> : unit && <>
        {note && <p className="notice success" role="status">{note}</p>}
        {actionError && <p className="notice error" role="alert">{actionError}</p>}
        <div className="showroom-detail">
          <div className="showroom-detail-media">
            <UnitPhoto key={`${unit.revision}/${side}`} unit={unit} side={side} priority allowRetry />
            <div className="showroom-angles" role="group" aria-label="Sudut foto">
              {angles.map((angle) => <Button key={angle} type="button" variant="secondary" aria-pressed={angle === side} onClick={() => setSide(angle)}>
                <span>{photos[angle].label}</span>{!canLoadPhoto(unit, angle) && <small>Belum ada</small>}
              </Button>)}
            </div>
          </div>
          <Panel title="Spesifikasi unit">
            <div className="showroom-detail-price"><strong>{money(unit.price)}</strong><Badge>{statusLabels[unit.status]}</Badge></div>
            {unit.status === "reserved" && <p className="showroom-detail-note">Unit sedang dipesan. Pilih Terjual untuk menandai unit terjual atau Lepas reservasi untuk mengembalikan ke Tersedia.</p>}
            {unit.status === "sold" && <p className="showroom-detail-note">Unit sudah terjual. Status final dan tidak dapat diubah.</p>}
            {unit.status === "available" && angles.some((angle) => !canLoadPhoto(unit, angle)) &&
              <p className="showroom-detail-note">Unit lama belum punya tiga sudut foto. Lengkapi foto sebelum menyimpan perubahan dengan status Tersedia.</p>}
            <dl className="showroom-specs">
              {unit.inventory_code && <div><dt>Kode inventaris</dt><dd>{unit.inventory_code}</dd></div>}
              <div><dt>Merek</dt><dd>{unit.brand}</dd></div>
              <div><dt>Model</dt><dd>{unit.model}</dd></div>
              <div><dt>Tahun</dt><dd>{unit.year}</dd></div>
              <div><dt>Warna</dt><dd>{unit.color}</dd></div>
              <div><dt>Odometer</dt><dd>{formatNumber.format(unit.odometer)} km</dd></div>
            </dl>
            <h3>Catatan kondisi</h3><p className="showroom-condition">{unit.condition_notes}</p>
          </Panel>
        </div>
      </>}
    </div>
    {editor && <UnitEditor unit={editor} csrf={csrf} accountId={accountId} onClose={() => setEditor(undefined)}
      onSaved={(row) => { accept(row); setNote("Perubahan unit disimpan."); }} />}
    {sellOpen && unit && <FormModal title="Tandai motor terjual?" danger submit="Tandai Terjual"
      onClose={() => { if (!busyStatus) setSellOpen(false); }} onSubmit={() => changeStatus("sold")}>
      <p><strong>{unitName(unit)}</strong>{unit.inventory_code ? ` (${unit.inventory_code})` : ""} akan ditandai <strong>Terjual</strong>. Status ini final dan tidak dapat dibatalkan.</p>
    </FormModal>}
  </Page>;
}

const editorFields = {
  brand: "Merek", model: "Model", year: "Tahun", color: "Warna", odometer: "Odometer (km)",
  price: "Harga jual (Rp)", status: "Status", condition_notes: "Catatan kondisi",
} as const;
type EditField = keyof typeof editorFields;
const fieldNames = Object.keys(editorFields) as EditField[];
type Values = Record<EditField, string>;
function unitValues(unit?: Detail): Values {
  return {
    brand: unit?.brand ?? "", model: unit?.model ?? "", year: String(unit?.year ?? ""), color: unit?.color ?? "",
    odometer: String(unit?.odometer ?? ""), price: String(unit?.price ?? ""), status: unit?.status ?? "draft", condition_notes: unit?.condition_notes ?? "",
  };
}
const fieldText = (field: EditField, value: string) => field === "status" ? statusLabels[value as Status] : value || "Kosong";
const sessionNotice = "Sesi berakhir. Salin isian yang belum tersimpan sebelum masuk kembali. Setelah masuk, periksa katalog sebelum menambah ulang unit.";
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TARGET_BYTES = 1024 * 1024;

// Compress large uploads opportunistically. Keep the original on unsupported browsers or codecs;
// the server still verifies decoding, dimensions and memory before storing its own raster.
async function compactUpload(file: File): Promise<Blob> {
  if (file.size <= PHOTO_TARGET_BYTES || !["image/jpeg", "image/webp", "image/png"].includes(file.type) || !globalThis.createImageBitmap) return file;
  let image: ImageBitmap | undefined;
  try {
    image = await createImageBitmap(file, { imageOrientation: "from-image", resizeWidth: 1600, resizeQuality: "high" });
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.83, 0.70, 0.57]) {
      const encoded = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (encoded?.type === "image/jpeg" && encoded.size > 0 && encoded.size <= PHOTO_TARGET_BYTES) return encoded;
    }
  } catch {
    // Preserve the chosen file so upload still works on older Android WebViews.
  } finally { image?.close(); }
  return file;
}

function UnitEditor({ unit, csrf, accountId, onClose, onSaved }: { unit?: Detail; csrf: string; accountId: number; onClose: () => void; onSaved: (unit: Detail) => void }) {
  const [baseline, setBaseline] = useState(unit);
  const [values, setValues] = useState(() => unitValues(unit));
  const [stale, setStale] = useState(false);
  const [latest, setLatest] = useState<Detail>();
  const [recover, setRecover] = useState(false);
  const [replayedUnit, setReplayedUnit] = useState<Unit>();
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const key = useCommandKey(`showroom:create:${accountId}`);
  const compressed = useRef<Partial<Record<Side, { file: File; blob: Blob }>>>({});
  const change = (field: EditField, value: string) => setValues((initial) => ({ ...initial, [field]: value }));

  async function save(form: FormData) {
    if (checking) throw new RequestError("Tunggu pemeriksaan selesai.", 0);
    if (stale) throw new RequestError("Tinjau versi terbaru unit sebelum menyimpan.", 409);
    if (replayedUnit) throw new RequestError("Buka unit yang tercatat atau pilih untuk membuat unit lain.", 409);
    setFeedback("");
    const errors: Record<string, string[]> = {};
    const uploads: { side: Side; file: File }[] = [];
    for (const side of angles) {
      const { field, label, flag } = photos[side];
      const file = form.get(field);
      if (!(file instanceof File) || !file.name) {
        form.delete(field);
        if (values.status === "available" && !baseline?.[flag]) errors[field] = [`Foto ${label.toLowerCase()} wajib ada untuk status Tersedia.`];
      } else if (file.size === 0 || file.size > PHOTO_MAX_BYTES) {
        errors[field] = ["Pilih foto yang tidak kosong dengan ukuran maksimal 5 MB."];
      } else uploads.push({ side, file });
    }
    if (Object.keys(errors).length) throw new RequestError("Lengkapi foto unit yang ditandai.", 422, errors);
    for (const { side, file } of uploads) {
      const prepared = compressed.current[side];
      const blob = prepared?.file === file ? prepared.blob : await compactUpload(file);
      compressed.current[side] = { file, blob };
      form.set(photos[side].field, blob, blob === file ? file.name : `${side}.jpg`);
    }

    if (baseline) form.set("revision", String(baseline.revision));
    // Keep the same ID while a result is uncertain, even if the owner changes a field after a timeout.
    else form.set("request_id", key.current());
    const path = baseline ? `showroom/${baseline.id}` : "showroom";
    try {
      const result = await request<Detail>(path, "POST", csrf, form);
      if (!result || !Number.isSafeInteger(result.id) || !Number.isInteger(result.revision)) {
        throw new RequestError("Respons simpan tidak lengkap. Hasil simpan belum diketahui.", 200);
      }
      if (!baseline && result.replayed_request) {
        setRecover(true);
        setReplayedUnit(result);
        throw new RequestError("Percobaan ini sudah tersimpan. Buka unit yang tercatat atau pilih untuk membuat unit lain.", 409);
      }
      if (!baseline) key.clear();
      onSaved(result);
    } catch (problem) {
      const code = problem instanceof RequestError ? problem.status : 0;
      if (baseline && code === 409) setStale(true);
      if ((code === 409 && !baseline) || code === 0 || code >= 500 || (code >= 200 && code < 300)) {
        if (baseline) setStale(true);
        else setRecover(true);
      }
      if (problem instanceof SessionExpired) throw new RequestError(sessionNotice, 401);
      if (problem instanceof RequestError && (code === 0 || code >= 500 || (code >= 200 && code < 300))) {
        throw new RequestError("Hasil simpan belum diketahui. Isian dan foto tetap ada; periksa hasilnya setelah koneksi pulih.", code);
      }
      throw problem;
    }
  }

  async function checkSave() {
    if (checking) return;
    setChecking(true);
    setFeedback("");
    try {
      if (baseline) {
        const data = await request<Detail>(`showroom/${baseline.id}`);
        if (!data || data.id !== baseline.id || !Number.isInteger(data.revision)) throw new Error("Versi terbaru belum dapat dibaca. Coba lagi.");
        setLatest(data);
      } else {
        const data = await request<Unit[]>(`showroom?request_id=${encodeURIComponent(key.current())}`);
        if (!data.length) setFeedback("Unit belum terlihat. Coba simpan lagi di formulir ini agar percobaan yang sama tidak membuat dua unit.");
        else setReplayedUnit(data[0]);
      }
    } catch (problem) {
      setFeedback(problem instanceof SessionExpired ? sessionNotice : problem instanceof Error ? problem.message : "Pemeriksaan belum berhasil.");
    } finally {
      setChecking(false);
    }
  }

  function review(expected: Detail) {
    const previous = unitValues(baseline);
    const incoming = unitValues(expected);
    const next = { ...incoming };
    for (const field of fieldNames) if (values[field] !== previous[field]) next[field] = values[field];
    setValues(next);
    setBaseline(expected);
    setStale(false);
    setLatest(undefined);
    setFeedback("Versi terbaru dimuat. Perubahan Anda masih ada. Periksa isian sebelum menyimpan lagi.");
  }

  const previousValues = unitValues(baseline);
  const latestValues = latest && unitValues(latest);
  const changed = latestValues ? fieldNames.filter((field) => previousValues[field] !== latestValues[field]) : [];
  return <FormModal title={unit ? "Edit unit showroom" : "Tambah unit showroom"} onClose={onClose} onSubmit={save} wide
    submit={unit ? "Simpan perubahan" : "Simpan unit"}>
    {(recover || stale) && <div className="showroom-recovery">
      {!latest && !replayedUnit && <Button type="button" variant="secondary" disabled={checking} onClick={() => void checkSave()}>
        {checking ? "Memeriksa…" : baseline ? "Periksa versi terbaru" : "Periksa percobaan simpan"}
      </Button>}
      {latest && <>
        <p>Revisi terkini: {latest.revision}. {locked(latest) ? "Unit tidak dapat diedit melalui katalog." : "Tinjau perubahan di bawah sebelum melanjutkan."}</p>
        {latestValues && changed.length > 0 && <dl className="showroom-latest">{changed.map((field) => <div key={field}>
          <dt>{editorFields[field]}</dt><dd>Versi terbaru: {fieldText(field, latestValues[field])}</dd>
          {values[field] !== previousValues[field] && <dd>Isian Anda: {fieldText(field, values[field])}</dd>}
        </div>)}</dl>}
        {!locked(latest) && <>
          <p>Kolom yang Anda ubah tetap dipakai. Foto pilihan Anda akan mengganti sudut terkait; foto lain mengikuti versi terbaru.</p>
          <Button type="button" variant="secondary" onClick={() => review(latest)}>Pakai versi terbaru dan pertahankan isian saya</Button>
        </>}
      </>}
      {replayedUnit && <>
        <p>Percobaan ini sudah mencatat {unitName(replayedUnit)} ({replayedUnit.inventory_code}). Periksa unit tersebut sebelum menambah unit lain.</p>
        <div className="showroom-recovery-actions">
          <Button type="button" variant="secondary" onClick={() => {
            if (!window.confirm("Buka unit yang tercatat dan tutup formulir ini?")) return;
            key.clear();
            go(unitRoute(replayedUnit.id), { discardDraft: true });
          }}>Buka unit tercatat</Button>
          <Button type="button" variant="secondary" onClick={() => {
            if (!window.confirm("Isian ini untuk motor lain, bukan unit yang sudah tercatat?")) return;
            key.clear(); setRecover(false); setReplayedUnit(undefined);
          }}>Pakai isian untuk unit lain</Button>
        </div>
      </>}
    </div>}
    {feedback && <p className="notice" role="status">{feedback}</p>}
    <div className="showroom-form-grid">
      <Field label="Merek" name="brand" required maxLength={60} value={values.brand} onChange={(event) => change("brand", event.target.value)} />
      <Field label="Model" name="model" required maxLength={100} value={values.model} onChange={(event) => change("model", event.target.value)} />
      <Field label="Tahun" name="year" type="number" required min={1900} max={new Date().getFullYear() + 1} value={values.year} onChange={(event) => change("year", event.target.value)} />
      <Field label="Warna" name="color" required maxLength={60} value={values.color} onChange={(event) => change("color", event.target.value)} />
      <Field label="Odometer (km)" name="odometer" type="number" required min={0} max={9999999} value={values.odometer} onChange={(event) => change("odometer", event.target.value)} />
      <Field label="Harga jual (Rp)" name="price" type="number" required min={1} max={2000000000} value={values.price} onChange={(event) => change("price", event.target.value)} />
    </div>
    <Select label="Status" name="status" value={values.status} onChange={(value) => change("status", value)}
      hint="Status Dipesan dan Terjual diatur lewat tombol di halaman detail unit.">
      {catalogStatuses.map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}
    </Select>
    <TextArea label="Catatan kondisi" name="condition_notes" required maxLength={3000} rows={3}
      value={values.condition_notes} onChange={(value) => change("condition_notes", value)} />
    <fieldset className="showroom-upload">
      <legend>Foto unit</legend>
      <p>Gunakan JPEG, PNG, atau WebP, maksimal 5 MB per foto. Pilih Draf bila ingin melengkapi foto nanti. Status Tersedia perlu ketiga sudut.</p>
      {angles.map((side) => <Field key={side} label={`${baseline?.[photos[side].flag] ? "Ganti foto" : "Foto"} ${photos[side].label.toLowerCase()}`}
        name={photos[side].field} type="file" accept="image/jpeg,image/png,image/webp"
        hint={baseline?.[photos[side].flag] ? "Biarkan kosong untuk memakai foto tersimpan." : undefined} />)}
    </fieldset>
  </FormModal>;
}
