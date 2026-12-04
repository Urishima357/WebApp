import { useEffect, useState } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, FormModal, Icon, LinkButton, Page, Panel, go, href } from "../components/ui.tsx";
import { money } from "../lib/domain.ts";
import { request, SessionExpired } from "./Operations.tsx";
import "../styles/showroom-catalog.css";

const statusLabels = { draft: "Draf", available: "Tersedia", reserved: "Dipesan", sold: "Terjual", archived: "Diarsipkan" };
type Status = keyof typeof statusLabels;
const referencePhotos = {
  beat: { height: 1001, source: "2019_Honda_BeAT_eSP_CBS_110_(20211007).jpg", author: "オーバードライブ83", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" },
  nmax: { height: 948, source: "2020_Yamaha_NMAX_155_ABS_(20200810)_01.jpg", author: "オーバードライブ83", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" },
  scoopy: { height: 960, source: "2022_Honda_Scoopy_110.jpg", author: "MoCars", license: "CC0 1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" },
} as const;
type Unit = {
  id: number; brand: string; model: string; year: number; color: string; odometer: number;
  price: number; status: Status; has_photo: boolean; is_demo: boolean;
  reference_photo: keyof typeof referencePhotos | null;
};
type Detail = Unit & { condition_notes: string };
const formatNumber = new Intl.NumberFormat("id-ID");
const unitName = (unit: Unit) => `${unit.brand} ${unit.model}`;
const unitRoute = (id: number) => `/showroom/${id}`;

function UnitPhoto({ unit, priority = false }: { unit: Unit; priority?: boolean }) {
  const [failed, setFailed] = useState(false);
  const key = unit.reference_photo;
  const reference = unit.is_demo && key ? referencePhotos[key] : undefined;
  const src = reference ? `/images/showroom/${key}.jpg` : unit.has_photo ? `/pilot/api/showroom/${unit.id}/photo` : undefined;
  return <div className="showroom-photo">
    {src && !failed ? <>
      <img src={src} alt={`Foto ${reference ? "referensi" : "unit"} ${unitName(unit)}`}
        width={reference ? 960 : 640} height={reference?.height ?? 480} loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"} onError={() => setFailed(true)} />
      {reference && <span className="showroom-photo-label">Foto referensi</span>}
    </> : <span className="showroom-photo-empty"><Icon name="motor" size={44} />{failed ? "Foto gagal dimuat" : "Foto unit belum tersedia"}</span>}
  </div>;
}

function ReferenceCredit({ unit }: { unit: Detail }) {
  const reference = unit.is_demo && unit.reference_photo ? referencePhotos[unit.reference_photo] : undefined;
  if (!reference) return null;
  return <p className="showroom-photo-credit">Foto referensi. Warna dan tahun dapat berbeda dari data contoh.<br />
    <a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(reference.source)}`}>Foto oleh {reference.author}</a>
    {" · "}<a href={reference.licenseUrl}>{reference.license}</a> · Versi 960 px, tanpa perubahan lain.
  </p>;
}

export function ShowroomCatalog({ csrf, id, onExpired }: { csrf: string; id?: string; onExpired: () => void }) {
  const [units, setUnits] = useState<Unit[]>();
  const [detail, setDetail] = useState<Detail>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("recent");
  const [editor, setEditor] = useState<"new" | Detail>();
  const [photoVersion, setPhotoVersion] = useState(0);
  const [note, setNote] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setNote("");
    setEditor(undefined);
    const task = id ? request<Detail>(`showroom/${id}`, "GET", "", undefined, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setDetail(result); }) :
      request<Unit[]>("showroom", "GET", "", undefined, controller.signal)
        .then((result) => { if (!controller.signal.aborted) setUnits(result); });
    void task.catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setError(problem.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, attempt, onExpired]);

  const selected = detail && String(detail.id) === id ? detail : undefined;
  const brands = [...new Set(units?.map((unit) => unit.brand))].sort((a, b) => a.localeCompare(b, "id"));
  const filtered = (units ?? []).filter((unit) => (!brand || unit.brand === brand) && (!status || unit.status === status) &&
    `${unitName(unit)} ${unit.year} ${unit.color}`.toLocaleLowerCase("id").includes(query.trim().toLocaleLowerCase("id")))
    .sort((a, b) => sort === "low" ? a.price - b.price : sort === "high" ? b.price - a.price : b.id - a.id);

  async function save(form: FormData) {
    if (!editor) return;
    const photo = form.get("photo");
    if (photo instanceof File && !photo.size) form.delete("photo");
    if (photo instanceof File && photo.size > 5 * 1024 * 1024) throw new Error("Ukuran foto maksimal 5 MB.");
    try {
      const result = await request<Detail>(editor === "new" ? "showroom" : `showroom/${editor.id}`, "POST", csrf, form);
      if (editor === "new") go(unitRoute(result.id));
      else {
        setDetail(result);
        setPhotoVersion((version) => version + 1);
        setNote("Perubahan unit disimpan.");
      }
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else throw problem;
    }
  }

  return <Page title={id && selected ? unitName(selected) : "Showroom"} icon="motor" back={id ? "/showroom" : undefined}
    subtitle={id ? "Detail unit showroom" : "Katalog motor dan harga jual Garasi Hobby."}
    action={!loading && !error && (id ? selected && !selected.is_demo && <Button type="button" variant="secondary" icon="edit" onClick={() => setEditor(selected)}>Edit unit</Button> :
      <Button type="button" icon="plus" onClick={() => setEditor("new")}>Tambah unit</Button>)}>
    {error ? <Panel>
      <ErrorMessage error={error} />
      <Button type="button" variant="secondary" onClick={() => retry((value) => value + 1)}>Coba lagi</Button>
    </Panel> : loading ? <Panel><p role="status">Memuat {id ? "detail motor" : "katalog showroom"}…</p></Panel> : id && selected ? <>
      {note && <p className="notice success" role="status">{note}</p>}
      <div className="showroom-detail">
        <div className="showroom-detail-media">
          <UnitPhoto key={`${selected.id}/${photoVersion}`} unit={selected} priority />
          <ReferenceCredit unit={selected} />
        </div>
        <Panel title="Spesifikasi unit">
          <div className="showroom-detail-price"><strong>{money(selected.price)}</strong><Badge>{selected.is_demo ? "Data contoh" : statusLabels[selected.status]}</Badge></div>
          <dl className="showroom-specs">
            <div><dt>Merek</dt><dd>{selected.brand}</dd></div>
            <div><dt>Model</dt><dd>{selected.model}</dd></div>
            <div><dt>Tahun</dt><dd>{selected.year}</dd></div>
            <div><dt>Warna</dt><dd>{selected.color}</dd></div>
            <div><dt>Odometer</dt><dd>{formatNumber.format(selected.odometer)} km</dd></div>
          </dl>
          <h3>Catatan kondisi</h3><p className="showroom-condition">{selected.condition_notes}</p>
        </Panel>
      </div>
    </> : !id && units?.length ? <>
      <div className="panel showroom-toolbar">
        <label className="field"><span>Cari motor</span><input type="search" value={query} autoComplete="off"
          placeholder="Merek, model, tahun, atau warna" onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="field"><span>Merek</span><select value={brand} onChange={(event) => setBrand(event.target.value)}>
          <option value="">Semua merek</option>{brands.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label className="field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Semua status</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="field"><span>Urutkan</span><select value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="recent">Terbaru ditambahkan</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option>
        </select></label>
      </div>
      <p className="showroom-results" role="status">{filtered.length} unit ditampilkan</p>
      {filtered.length ? <div className="showroom-grid">{filtered.map((unit, index) => <article className="showroom-card" key={unit.id}>
        <UnitPhoto unit={unit} priority={index === 0} />
        <div className="showroom-card-info">
          <div className="showroom-card-meta"><span>{unit.year} · {formatNumber.format(unit.odometer)} km</span><Badge>{unit.is_demo ? "Data contoh" : statusLabels[unit.status]}</Badge></div>
          <h2><a className="showroom-detail-link" href={href(unitRoute(unit.id))}>{unitName(unit)}</a></h2>
          <p>{unit.color}</p>
          <strong className="showroom-card-price">{money(unit.price)}</strong>
        </div>
      </article>)}</div> : <Panel title="Hasil pencarian"><Empty title="Motor tidak ditemukan" description="Coba kata lain atau kosongkan filter."
        action={<Button type="button" variant="secondary" onClick={() => { setQuery(""); setStatus(""); setBrand(""); }}>Reset pencarian</Button>} /></Panel>}
    </> : !id ? <Panel title="Katalog motor"><Empty title="Belum ada unit showroom" description="Tambahkan motor yang dijual beserta harga, kondisi, dan foto unitnya." /></Panel> :
      <Panel title="Detail unit"><Empty title="Unit tidak ditemukan" action={<LinkButton to="/showroom" secondary>Kembali ke showroom</LinkButton>} /></Panel>}
    {editor && <UnitEditor unit={editor === "new" ? undefined : editor} onClose={() => setEditor(undefined)} onSave={save} />}
  </Page>;
}

function UnitEditor({ unit, onClose, onSave }: { unit?: Detail; onClose: () => void; onSave: (form: FormData) => Promise<void> }) {
  return <FormModal title={unit ? "Edit unit showroom" : "Tambah unit showroom"} onClose={onClose} onSubmit={onSave} wide
    submit={unit ? "Simpan perubahan" : "Simpan unit"}>
    <div className="showroom-form-grid">
      <Field label="Merek" name="brand" required maxLength={60} defaultValue={unit?.brand} />
      <Field label="Model" name="model" required maxLength={100} defaultValue={unit?.model} />
      <Field label="Tahun" name="year" type="number" required min={1900} max={new Date().getFullYear() + 1} defaultValue={unit?.year} />
      <Field label="Warna" name="color" required maxLength={60} defaultValue={unit?.color} />
      <Field label="Odometer (km)" name="odometer" type="number" required min={0} max={9999999} defaultValue={unit?.odometer} />
      <Field label="Harga jual (Rp)" name="price" type="number" required min={1} max={2000000000} defaultValue={unit?.price} />
    </div>
    <label className="field"><span>Status</span><select name="status" defaultValue={unit?.status ?? "draft"}>
      {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label className="field"><span>Catatan kondisi</span><textarea name="condition_notes" required maxLength={3000} rows={3} defaultValue={unit?.condition_notes} /></label>
    <Field label={unit?.has_photo ? "Ganti foto utama" : "Foto utama"} name="photo" type="file" accept="image/jpeg,image/png,image/webp"
      hint="Gunakan foto unit ini dalam format JPEG, PNG, atau WebP, maksimal 5 MB." />
  </FormModal>;
}
