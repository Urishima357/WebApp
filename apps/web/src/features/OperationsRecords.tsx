import { useEffect, useId, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { Button, Empty, ErrorMessage, Field, Icon, Modal } from "../components/ui.tsx";
import { request, SessionExpired } from "./Operations.tsx";

export type Entry = { id: number; name: string };
export type Customer = Entry & { phone_hint?: string | null; vehicles: { id: number; model: string; plate: string | null }[] };
export type Item = Entry & { code: string; kind: "part" | "service"; unit: string; balance: number; price?: number; average_cost?: number | string | null };
export type Choice = Entry & { detail?: string };

type PageData<T> = { data: T[]; page: number; per_page: number; total: number; last_page: number };
type PageResponse<T> = { path: string; attempt: number } & ({ page: PageData<T> } | { error: string });
const number = new Intl.NumberFormat("id-ID");

export function useRecordPage<T>(resource: string, onExpired: () => void, filters: Record<string, string> = {}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<PageResponse<T>>();
  const [pagination, setPagination] = useState<{ query: string; filters: string; lastPage: number }>();
  const pending = search.trim() !== query;
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => { setPage(1); setQuery(search.trim()); }, 275);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  const filterKey = new URLSearchParams(filters).toString();
  const params = new URLSearchParams({ ...filters, page: String(page), per_page: "20" });
  if (query) params.set("q", query);
  const path = `${resource}?${params.toString()}`;
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    void request<PageData<T>>(path, "GET", "", undefined, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(result?.data) || !Number.isInteger(result.last_page) || result.last_page < 1) {
        throw new Error("Daftar dari server tidak dapat dibaca. Muat ulang untuk mencoba lagi.");
      }
      if (page > result.last_page) {
        setPage(result.last_page);
        return;
      }
      setPagination({ query, filters: filterKey, lastPage: result.last_page });
      setResponse({ path, attempt, page: result });
    }).catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setResponse({ path, attempt, error: problem.message });
    });
    return () => controller.abort();
  }, [pending, path, page, query, filterKey, attempt, onExpired]);

  const current = !pending && response?.path === path && response.attempt === attempt ? response : undefined;
  return {
    search, setSearch, query, page, setPage,
    lastPage: !pending && pagination?.query === query && pagination.filters === filterKey ? pagination.lastPage : 1,
    data: current && "page" in current ? current.page : undefined,
    error: current && "error" in current ? current.error : "",
    busy: !current,
    reload: () => setAttempt((previous) => previous + 1),
  };
}

type Listing<T> = ReturnType<typeof useRecordPage<T>>;

export function RecordSearch({ label, listing, id }: { label: string; listing: Listing<unknown>; id?: string }) {
  return <Field id={id} label={label} type="search" autoComplete="off" maxLength={100}
    value={listing.search} onChange={(event) => listing.setSearch(event.target.value)} />;
}

export function RecordResults<T>({ listing, label, empty, children }: {
  listing: Listing<T>; label: string; empty: ReactNode; children: (rows: T[]) => ReactNode;
}) {
  const { busy, error, data, query, page, lastPage, reload, setPage } = listing;
  return <>
    <p className={busy ? "ops-list-state" : "sr-only"} role="status">
      {busy ? "Memuat daftar…" : data ? `${number.format(data.total)} hasil untuk ${label}. Halaman ${number.format(page)} dari ${number.format(lastPage)}.` : ""}
    </p>
    {error ? <>
      <ErrorMessage error={error} />
      <Button type="button" variant="secondary" onClick={reload}>Coba muat daftar lagi</Button>
    </> : !busy && (data?.data.length ? children(data.data) : query ? <Empty title="Tidak ada hasil" description="Ubah kata kunci atau filter pencarian." /> : empty)}
    {lastPage > 1 && <nav className="ops-pagination" aria-label={`Halaman ${label}`}>
      <p>Halaman {number.format(page)} dari {number.format(lastPage)}{data && ` · ${number.format(data.total)} hasil`}</p>
      <div>
        <Button type="button" variant="secondary" aria-disabled={page <= 1 || busy} onClick={() => {
          if (page > 1 && !busy) setPage(page - 1);
        }}>Sebelumnya</Button>
        <Button type="button" variant="secondary" aria-disabled={page >= lastPage || busy} onClick={() => {
          if (page < lastPage && !busy) setPage(page + 1);
        }}>Berikutnya</Button>
      </div>
    </nav>}
  </>;
}

export function RecordLabel({ icon, name, detail }: { icon: string; name: string; detail?: string }) {
  return <div className="ops-record">
    <span className="ops-record-icon"><Icon name={icon} size={18} /></span>
    <div><strong>{name}</strong>{detail && <small>{detail}</small>}</div>
  </div>;
}

export function PickRecordButton({ label, name, placeholder, selected, choose, issue, id: providedId }: {
  label: string; name: string; placeholder: string; selected?: Choice; choose: () => void; issue?: string; id?: string;
}) {
  const generated = useId();
  const id = providedId ?? generated;
  return <div className="field">
    <label htmlFor={id}>{label}<span className="required" aria-hidden="true"> *</span></label>
    <Button id={id} name={name} type="button" variant="secondary" className="ops-choice" aria-haspopup="dialog"
      aria-label={`${label}: ${selected?.name ?? placeholder}`} aria-invalid={Boolean(issue) || undefined}
      aria-describedby={issue ? `${id}-error` : undefined} onClick={choose}>
      <span>{selected?.name ?? placeholder}</span>{selected?.detail && <small>{selected.detail}</small>}
    </Button>
    {issue && <small className="field-error" id={`${id}-error`}>{issue}</small>}
  </div>;
}

const pickLabels = {
  customers: { title: "Pilih pelanggan", search: "Cari nama, telepon, atau motor", empty: "Belum ada pelanggan yang dapat dipilih." },
  suppliers: { title: "Pilih pemasok", search: "Cari nama pemasok", empty: "Belum ada pemasok. Minta Owner menambahkan pemasok." },
  parts: { title: "Pilih suku cadang", search: "Cari kode atau nama suku cadang", empty: "Belum ada suku cadang. Minta Owner menambahkan barang ke katalog." },
};

type PickEntry = Entry & { phone_hint?: string | null; code?: string; unit?: string };
export function CatalogPicker({ group, selected, unavailable = [], onPick, onClose, onExpired }: {
  group: keyof typeof pickLabels; selected?: number; unavailable?: number[]; onPick: (choice: Choice) => void; onClose: () => void; onExpired: () => void;
}) {
  const labels = pickLabels[group];
  const listing = useRecordPage<PickEntry>("catalog", onExpired, { group });
  const searchId = useId();
  useLayoutEffect(() => {
    const search = document.getElementById(searchId);
    if (search?.closest("dialog[open]")) search.focus({ preventScroll: true });
  }, [searchId]);
  return <Modal title={labels.title} onClose={onClose}>{(close) => <div className="ops-picker">
    <RecordSearch label={labels.search} listing={listing} id={searchId} />
    <RecordResults listing={listing} label="pilihan" empty={<Empty title="Tidak ada pilihan" description={labels.empty} />}>
      {(entries) => <ul className="ops-list">{entries.map((entry) => {
        const detail = [entry.phone_hint, entry.code, entry.unit].filter(Boolean).join(" · ");
        const excluded = unavailable.includes(entry.id) && entry.id !== selected;
        return <li className="ops-row" key={entry.id}>
          <div><strong>{entry.name}</strong>{detail && <small className="ops-muted">{detail}</small>}</div>
          <Button type="button" variant="secondary" disabled={excluded} aria-label={excluded ? undefined : `Pilih ${entry.name}${detail ? ` (${detail})` : ""}`}
            onClick={() => { onPick({ id: entry.id, name: entry.name, detail }); close(true); }}>
            {excluded ? "Sudah dipilih" : entry.id === selected ? "Tetap pilih" : "Pilih"}
          </Button>
        </li>;
      })}</ul>}
    </RecordResults>
  </div>}</Modal>;
}

export function formText(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim();
}

export function FormFeedback({ message, errors, form, summary }: {
  message: string; errors: Record<string, string[]>;
  form: { current: HTMLFormElement | null }; summary: { current: HTMLDivElement | null };
}) {
  return <div ref={summary} tabIndex={-1} className="notice error form-error-summary" role="alert">
    <p>{message}</p>
    {Object.keys(errors).length > 0 && <ul>{Object.entries(errors).map(([name, messages]) => {
      const field = form.current?.elements.namedItem(name);
      const label = field instanceof HTMLInputElement || field instanceof HTMLButtonElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement ? field.labels?.[0]?.textContent?.replace(/\s*\*$/, "") : undefined;
      const row = /^lines\.(\d+)\./.exec(name);
      const prefix = row ? `Suku cadang ${Number(row[1]) + 1}, ` : "";
      const text = `${prefix}${label ? `${label}: ` : ""}${messages.join(" ")}`;
      return <li key={name}>{field instanceof HTMLElement && field.id ? <a href={`#${field.id}`} className="form-error-link" onClick={(event) => {
        event.preventDefault();
        field.focus();
      }}>{text}</a> : text}</li>;
    })}</ul>}
  </div>;
}
