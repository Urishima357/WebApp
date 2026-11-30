import { useState } from "react";
import { useStore } from "../app/store.tsx";
import {
  Button,
  ErrorMessage,
  Field,
  Icon,
  Modal,
  Photo,
} from "./ui.tsx";
import { balance, catalogLine, money, subtotal } from "../lib/domain.ts";
import type { Discount, Line } from "../lib/domain.ts";

export function PhotoUpload({
  labels,
  photos,
  onChange,
  allowAdditional = false,
}: {
  labels: string[];
  photos: string[];
  onChange: (p: string[]) => void;
  allowAdditional?: boolean;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(-1);

  const displayLabels = [
  ...labels,
  ...Array.from(
    {
      length: allowAdditional
        ? Math.max(0, photos.length - labels.length)
        : 0,
    },
    (_, i) => `Kondisi tambahan ${i + 1}`,
  ),
];

  async function upload(file: File, index: number) {
    setError("");
    setBusy(index);
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        file.size > 5 * 1024 * 1024
      )
        throw new Error("Gunakan JPEG, PNG, atau WebP maksimal 5 MB.");
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas
        .getContext("2d")!
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      let quality = 0.8;
      let data = canvas.toDataURL("image/jpeg", quality);
      while (data.length > 1100000 && quality > 0.3) {
        quality -= 0.1;
        data = canvas.toDataURL("image/jpeg", quality);
      }
      if (data.length > 1400000)
        throw new Error(
          "Foto terlalu besar setelah kompresi. Gunakan gambar yang lebih kecil.",
        );
      const updated = [...photos];
      updated[index] = data;
      onChange(updated);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Foto gagal diproses. Pilih ulang file; formulir tetap tersimpan di halaman.",
      );
    } finally {
      setBusy(-1);
    }
  }
  return (
    <div>
      <div className="photo-upload-grid">
        {displayLabels.map((label, i) => (
          <div
            className={`upload-tile ${photos[i] ? "filled" : ""}`}
            key={label}
          >
            {photos[i] && <Photo src={photos[i]} alt={label} />}
            <label className="upload-label">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture={allowAdditional ? "environment" : undefined}
                disabled={busy !== -1}
                onChange={(e) => {
                  if (e.target.files?.[0]) void upload(e.target.files[0], i);
                  e.target.value = "";
                }}
              />
              <span className="upload-plus">
                <Icon name={photos[i] ? "edit" : "camera"} size={22} />
              </span>
              <span>{busy === i ? "Memproses…" : label}</span>
              <small>
                {photos[i] 
                  ? "Ganti foto" 
                  : allowAdditional 
                    ? "Ambil Foto"
                    : "Tambahkan foto"}</small>
            </label>
            {(photos[i] || (allowAdditional && i >= labels.length)) && (
              <button
                type="button"
                className="upload-remove icon-button"
                aria-label={`Hapus foto ${label}`}
                disabled={busy !== -1}
                onClick={() => {
                  const updated = [...photos];

                  if (allowAdditional && i >= labels.length) {
                    updated.splice(i, 1);
                  } else {
                    updated[i] = "";
                  }

                  onChange(updated);
                }}
              >
                <Icon name="close" size={10} />
              </button>
            )}
          </div>
        ))}
      </div>
      {allowAdditional && (
  <Button
    type="button"
    variant="ghost"
    icon="plus"
    disabled={busy !== -1}
    onClick={() => {
      const updated = [...photos];

      while (updated.length < labels.length) {
        updated.push("");
      }

      updated.push("");
      onChange(updated);
    }}
  >
    Tambah foto kondisi lainnya
  </Button>
)}
      <p className="field-hint">
        JPEG, PNG, WebP · maksimal 5 MB. Foto demo disimpan di browser.
      </p>
      <ErrorMessage error={error} />
    </div>
  );
}
export function LineEditor({
  lines,
  onChange,
  service = false,
  readonly = false,
  correction = false,
}: {
  lines: Line[];
  onChange: (l: Line[]) => void;
  service?: boolean;
  readonly?: boolean;
  correction?: boolean;
}) {
  const { state } = useStore();
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const catalog = [
    ...(service
      ? state.services
          .filter((s) => s.active)
          .map((s) => ({ ...s, kind: "service" as const }))
      : []),
    ...state.items
      .filter((i) => i.active)
      .map((i) => ({ ...i, kind: "item" as const })),
    ].filter((x) => {
      const keyword = search.trim().toLowerCase();

      const searchableText =
        x.kind === "item"
          ? `${x.name} ${x.sku} ${x.brand}`
          : x.name;

      return searchableText.toLowerCase().includes(keyword);
    });
  return (
    <>
      <div className="line-list">
        {lines.map((l) => (
          <div className="line-row" key={l.id}>
      <div className="line-name">
        <strong>{l.name}</strong>
        <small>
          {l.kind === "item"
            ? `Suku cadang${l.used ? " · Pemakaian dikonfirmasi" : ""}`
            : "Jasa servis"}
        </small>

        {l.kind === "item" && !l.used && (() => {
          const item = state.items.find(
            (i) => i.id === l.ref
          );

          if (!item || !item.tracked) return null;

          const stock = balance(state, item.id);

          const required = lines
            .filter(
              (x) =>
                x.kind === "item" &&
                x.ref === l.ref &&
                !x.used
            )
            .reduce((sum, x) => sum + x.qty, 0);

          const shortage = Math.max(0, required - stock);

          return (
            <>
              <small
                style={{
                  color: stock <= 0 ? "#B43E35" : "inherit",
                }}
              >
                {stock <= 0 ? "Stok habis" : "Stok tersedia"}
                {" · "}{stock} {item.unit}
              </small>

              {shortage > 0 && (
                <small
                  style={{
                    color: "#B43E35",
                    fontWeight: 600,
                  }}
                >
                  Kekurangan {shortage} {item.unit}
                </small>
              )}
            </>
          );
        })()}
      </div>
            {readonly ? (
              <span>{l.qty} ×</span>
            ) : (
<input
  type="text"
  inputMode="numeric"
  pattern="[0-9]*"
  maxLength={6}
  className="qty-input"
  aria-label={`Jumlah ${l.name}`}
  value={l.qty === 0 ? "" : String(l.qty)}
  disabled={l.used}
  onChange={(e) => {
    const raw = e.target.value;

    if (!/^\d*$/.test(raw)) return;

    onChange(
      lines.map((x) =>
        x.id === l.id
          ? {
              ...x,
              qty: raw === "" ? 0 : Math.min(100000, Number(raw)),
            }
          : x,
      ),
    );
  }}
  onBlur={() => {
    if (l.qty < 1) {
      onChange(
        lines.map((x) =>
          x.id === l.id ? { ...x, qty: 1 } : x,
        ),
      );
    }
  }}
/>
            )}
            {correction ? (
              <input
                className="correction-price"
                type="number"
                min={0}
                step={1}
                aria-label={`Harga koreksi ${l.name}`}
                value={l.price}
                onChange={(e) =>
                  onChange(
                    lines.map((x) =>
                      x.id === l.id
                        ? { ...x, price: Number(e.target.value) }
                        : x,
                    ),
                  )
                }
              />
            ) : (
              <span className="money">{money(l.qty * l.price)}</span>
            )}
            {!readonly && !l.used && (
              <button
                className="icon-button"
                type="button"
                aria-label={`Hapus ${l.name}`}
                onClick={() => onChange(lines.filter((x) => x.id !== l.id))}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
      {!readonly && (
        <Button
          type="button"
          variant="ghost"
          icon="plus"
          onClick={() => setPicker(true)}
        >
          Tambah item
        </Button>
      )}
      <div className="total-row">
        <span>Subtotal</span>
        <strong>{money(subtotal(lines))}</strong>
      </div>
      {picker && (
        <Modal title="Tambah jasa atau barang" onClose={() => setPicker(false)}>
          <input
            autoFocus
            data-autofocus
            className="full"
            placeholder="Cari jasa atau barang..."
            aria-label="Cari jasa atau barang"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="picker-list">
            {catalog.length === 0 && (
              <div
                style={{
                  textAlign: "center",
                  padding: "24px 12px",
                }}
              >
                <Icon name="search" size={28} />
                <p>
                  <strong>Jasa atau barang tidak ditemukan</strong>
                </p>
                <small>
                  Coba gunakan nama, SKU, atau merek lain.
                </small>
              </div>
            )}
            {catalog.map((record) => (
              <button
                type="button"
                key={`${record.kind}-${record.id}`}
                disabled={
                  !service &&
                  record.kind === "item" &&
                  record.tracked &&
                  balance(state, record.id) <= 0
                }
                onClick={() => {
                  onChange([...lines, catalogLine(record, record.kind)]);
                  setPicker(false);
                }}
              >
                <span>
                  <strong>{record.name}</strong>
                  {record.kind === "item" && (
                    <small>
                      {record.sku} · {record.brand}
                    </small>
                  )}
                  <small
                    style={{
                      color:
                        record.kind === "item" &&
                        balance(state, record.id) <= 0
                          ? "#B43E35"
                          : undefined,
                    }}
                  >
                    {record.kind === "item"
                      ? `${balance(state, record.id) <= 0 ? "Stok habis ·" : "Stok"} ${balance(state, record.id)} ${"unit" in record ? record.unit : ""}`
                      : record.type}
                  </small>
                </span>
                <span>
                  {money(record.price)}
                  <Icon name="plus" size={16} />
                </span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
export function DiscountEditor({
  value,
  onChange,
}: {
  value: Discount;
  onChange: (v: Discount) => void;
}) {
  return (
    <details className="details">
      <summary>
        Diskon <span>{money(value.amount)}</span>
      </summary>
      <div className="form-grid">
        <Field
          label="Potongan (Rp)"
          type="number"
          min={0}
          step={1}
          value={value.amount}
          onChange={(e) =>
            onChange({ ...value, amount: Number(e.target.value) })
          }
        />
        <Field
          label="Alasan diskon"
          value={value.reason}
          required={value.amount > 0}
          onChange={(e) => onChange({ ...value, reason: e.target.value })}
        />
      </div>
      <small>Diskon di atas batas role memerlukan persetujuan owner.</small>
    </details>
  );
}

export function CustomerSelect({
  value,
  onChange,
  optional = false,
}: {
  value: string;
  onChange: (v: string) => void;
  optional?: boolean;
}) {
  const { state } = useStore();
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");

  const selected = state.customers.find(
    (c) => c.id === value,
  );

  const keyword = search.trim().toLowerCase();

  const filtered = state.customers.filter((c) => {
    const customerMatches = `${c.name} ${c.contact ?? ""}`
      .toLowerCase()
      .includes(keyword);  
    
     const vehicleMatches = state.vehicles.some(
     (v) =>
      v.customerId === c.id &&
      `${v.plate} ${v.brand} ${v.model}`
        .toLowerCase()
        .includes(keyword),
  );

  return customerMatches || vehicleMatches;
});

  function chooseCustomer(id: string) {
    onChange(id);
    setPicker(false);
    setSearch("");
  }

  return (
    <div>
      <Field
        label="Pelanggan"
        required={!optional}
        value={selected?.name ?? ""}
        placeholder={
          optional
            ? "Pelanggan umum"
            : "Cari atau pilih pelanggan"
        }
        readOnly
        onClick={() => {
          setSearch("");
          setPicker(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSearch("");
            setPicker(true);
          }
        }}
      />

      {picker && (
        <Modal
          title="Pilih pelanggan"
          onClose={() => setPicker(false)}
        >
          <input
            autoFocus
            data-autofocus
            className="full"
            placeholder="Cari nama atau motor pelanggan..."
            aria-label="Cari pelanggan berdasarkan nama, kontak, pelat, merek, atau model motor"
            value={search}
            onChange={(e) =>
              setSearch(e.target.value)
            }
          />

          <div className="picker-list">
            {optional && (
              <button
                type="button"
                onClick={() => chooseCustomer("")}
              >
                <span>
                  <strong>Pelanggan umum</strong>
                  <small>Tanpa data pelanggan</small>
                </span>
              </button>
            )}

            {filtered.map((c) => (
              <button
                type="button"
                key={c.id}
                onClick={() => chooseCustomer(c.id)}
              >
                <span>
                  <strong>{c.name}</strong>
                  <small>
                    {c.contact || "Kontak belum tersedia"}
                  </small>
                </span>
                <Icon name="plus" size={16} />
              </button>
            ))}

            {filtered.length === 0 && (
              <p className="field-hint">
                Pelanggan tidak ditemukan.
                Coba gunakan nama, kontak, atau identitas motor lain.
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}