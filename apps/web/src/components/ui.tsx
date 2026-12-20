import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  FormEvent,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

const DraftScope = createContext<symbol | undefined>(undefined);
const drafts = new Map<symbol, symbol | undefined>();

function forgetDraftScope(scope: symbol | undefined) {
  if (scope === undefined) return;
  for (const [guard, owner] of drafts) if (owner === scope) drafts.delete(guard);
  if (!drafts.size) window.removeEventListener("beforeunload", onBeforeUnload);
}
const discardMessage = "Perubahan belum disimpan. Tetap keluar tanpa menyimpan?";
let approvedHash: string | undefined;

function onBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

// A shared registry gives one prompt even if an editor and its enclosing form are both dirty.
export function useDraftGuard(dirty: boolean): void {
  useDirtyDraft(dirty, useContext(DraftScope));
}

function useDirtyDraft(dirty: boolean, scope: symbol | undefined): void {
  useLayoutEffect(() => {
    if (!dirty) return;
    const guard = Symbol();
    if (!drafts.size) window.addEventListener("beforeunload", onBeforeUnload);
    drafts.set(guard, scope);
    return () => {
      drafts.delete(guard);
      if (!drafts.size) window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty, scope]);
}

export function confirmDraftExit(): boolean {
  return !drafts.size || window.confirm(discardMessage);
}

export function approveHashChange(hash: string): boolean {
  if (!confirmDraftExit()) return false;
  approvedHash = hash;
  return true;
}

export function acceptHashChange(hash: string): boolean {
  const approved = approvedHash === hash;
  approvedHash = undefined;
  return approved || confirmDraftExit();
}

export const href = (path: string) => `#${path}`;
export function go(path: string, { discardDraft = false } = {}) {
  const hash = href(path);
  if (hash === location.hash) return;
  approvedHash = discardDraft ? hash : undefined;
  location.hash = hash;
}
export function Icon({ name, size = 20 }: { name: string; size?: number | string }) {
  const aliases: Record<string, string> = { back: "arrow", down: "chevron", close: "plus", list: "menu" };
  const file = aliases[name] || name;
  return (
    <span
      className={`icon icon-${name}`}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        "--icon": `url("/icons/${file}.png")`,
      } as CSSProperties}
    />
  );
}
export function Button({
  children,
  variant = "primary",
  icon,
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  icon?: string;
}) {
  return (
    <button type={type} {...props} className={`button ${variant} ${className}`}>
      {icon && <Icon name={icon} size={18} />} {children}
    </button>
  );
}
export function LinkButton({
  to,
  children,
  icon,
  secondary = false,
}: {
  to: string;
  children: ReactNode;
  icon?: string;
  secondary?: boolean;
}) {
  return (
    <a
      className={`button ${secondary ? "secondary" : "primary"}`}
      href={href(to)}
    >
      {icon && <Icon name={icon} size={18} />} {children}
    </a>
  );
}
type FieldFeedback = { label: string; hint?: string; error?: string };
export type ValidationErrors = Record<string, string | string[] | undefined>;
const FormErrors = createContext<ValidationErrors>({});

function messageFor(errors: ValidationErrors, name?: string) {
  const value = name ? errors[name] : undefined;
  return Array.isArray(value) ? value.join(" ") : value;
}

function useFeedback({ id, name, hint, error }: Omit<FieldFeedback, "label"> & { id?: string; name?: string }, describedBy?: string) {
  const generatedId = useId();
  const errors = useContext(FormErrors);
  const fieldId = id ?? generatedId;
  const fieldError = error ?? messageFor(errors, name);
  return {
    id: fieldId,
    error: fieldError,
    describedBy: [describedBy, hint && `${fieldId}-hint`, fieldError && `${fieldId}-error`].filter(Boolean).join(" ") || undefined,
  };
}

function FieldFrame({ label, id, required, hint, error, children }: FieldFeedback & { id: string; required?: boolean; children: ReactNode }) {
  return <div className="field">
    <label htmlFor={id}>{label}{required && <span className="required" aria-hidden="true"> *</span>}</label>
    {children}
    {hint && <small id={`${id}-hint`}>{hint}</small>}
    {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
  </div>;
}

export function Field({ label, hint, error, ...props }: InputHTMLAttributes<HTMLInputElement> & FieldFeedback) {
  const feedback = useFeedback({ id: props.id, name: props.name, hint, error }, props["aria-describedby"]);
  return <FieldFrame label={label} id={feedback.id} required={props.required} hint={hint} error={feedback.error}>
    <input {...props} id={feedback.id} aria-invalid={feedback.error ? true : props["aria-invalid"]} aria-describedby={feedback.describedBy} />
  </FieldFrame>;
}

export function Select({ label, hint, error, children, onChange, ...props }:
  Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange"> & FieldFeedback & { onChange?: (value: string) => void }) {
  const feedback = useFeedback({ id: props.id, name: props.name, hint, error }, props["aria-describedby"]);
  return <FieldFrame label={label} id={feedback.id} required={props.required} hint={hint} error={feedback.error}>
    <select {...props} id={feedback.id} aria-invalid={feedback.error ? true : props["aria-invalid"]} aria-describedby={feedback.describedBy}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}>{children}</select>
  </FieldFrame>;
}

export function TextArea({ label, hint, error, onChange, ...props }:
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange"> & FieldFeedback & { onChange?: (value: string) => void }) {
  const feedback = useFeedback({ id: props.id, name: props.name, hint, error }, props["aria-describedby"]);
  return <FieldFrame label={label} id={feedback.id} required={props.required} hint={hint} error={feedback.error}>
    <textarea maxLength={2000} rows={3} {...props} id={feedback.id} aria-invalid={feedback.error ? true : props["aria-invalid"]}
      aria-describedby={feedback.describedBy} onChange={onChange ? (event) => onChange(event.target.value) : undefined} />
  </FieldFrame>;
}
export function Page({
  title,
  subtitle,
  action,
  back,
  icon,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  back?: string;
  icon?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} | Garasi Hobby`;
    ref.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <>
      <header className="page-heading" style={{ viewTransitionName: "page-heading" }}>
        <div className="heading-main">
          {back && (
            <a className="icon-button" href={href(back)} aria-label="Kembali">
              <Icon name="back" />
            </a>
          )}
          {icon && <span className="ops-heading-icon"><Icon name={icon} size={25} /></span>}
          <div>
            <h1 tabIndex={-1} ref={ref}>
              {title}
            </h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
        </div>
        <div className="page-actions">{action}</div>
      </header>
      <div className="page-body">{children}</div>
    </>
  );
}
export function Panel({
  title,
  action,
  children,
  className = "",
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || action) && (
        <div className="panel-heading">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Badge({ children }: { children: string }) {
  const progress = children === "Dikerjakan";
  const green = [
    "Paid",
    "Final",
    "Lunas",
    "Disetujui",
    "Selesai",
    "Tersedia",
    "Normal",
    "Aktif",
    "Refunded",
    "Siap Diambil",
  ].includes(children);
  const red = [
    "Batal",
    "Dibatalkan",
    "Ditolak",
    "Habis",
    "Failed",
    "Nonaktif",
  ].includes(children);
  const amber = [
    "Menipis",
    "Pending",
    "Reserved",
    "Menunggu Persetujuan",
    "Menunggu Barang",
    "Menunggu Pembayaran",
    "Refund Pending",
    "Expired",
    "Direvisi",
  ].includes(children);
  return (
    <span
      className={`badge ${progress ? "copper" : green ? "green" : red ? "red" : amber ? "amber" : "neutral"}`}
    >
      {children === "Paid"
        ? "Lunas"
        : children === "Failed"
          ? "Gagal"
          : children === "Expired"
            ? "Kedaluwarsa"
            : children}
    </span>
  );
}
export function Tabs({
  options,
  value,
  onChange,
}: {
  options: { id: string; label: string; count?: number }[];
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const container = ref.current;
    const update = () => {
      const active = container?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!active || !indicator.current) return;
      indicator.current.style.width = `${active.offsetWidth}px`;
      indicator.current.style.transform = `translateX(${active.offsetLeft}px)`;
    };
    update();
    const observer = new ResizeObserver(update);
    if (container) observer.observe(container);
    return () => observer.disconnect();
  }, [value, options]);
  return (
    <div ref={ref} className="tabs" role="tablist" aria-label="Bagian halaman">
      {options.map((o, index) => (
        <button
          key={o.id}
          role="tab"
          tabIndex={value === o.id ? 0 : -1}
          aria-selected={value === o.id}
          className={value === o.id ? "active" : ""}
          onClick={() => onChange(o.id)}
          onKeyDown={(e) => {
            const next =
              e.key === "ArrowRight"
                ? (index + 1) % options.length
                : e.key === "ArrowLeft"
                  ? (index + options.length - 1) % options.length
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? options.length - 1
                      : -1;
            if (next >= 0) {
              e.preventDefault();
              onChange(options[next].id);
              (
                e.currentTarget.parentElement?.children[next] as HTMLElement
              )?.focus();
            }
          }}
        >
          {o.label}
          {o.count !== undefined && <span>{o.count}</span>}
        </button>
      ))}
      <span ref={indicator} className="tab-indicator" aria-hidden="true" />
    </div>
  );
}
export function Search({
  value,
  onChange,
  placeholder = "Cari…",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="search">
      <label className="search-label" htmlFor={id}>Cari</label>
      <Icon name="search" size={19} />
      <input
        id={id}
        ref={input}
        aria-label={placeholder.startsWith("Cari") ? placeholder : `Cari: ${placeholder}`}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          className="icon-button"
          aria-label="Hapus pencarian"
          onClick={() => { onChange(""); input.current?.focus(); }}
        >
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
export function Empty({
  title = "Belum ada data",
  description = "Data yang sesuai belum ditemukan.",
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function ErrorMessage({ error }: { error: string }) {
  return error ? (
    <p className="notice error" role="alert">
      <Icon name="alert" size={18} />
      {error}
    </p>
  ) : null;
}
export function DemoNote({
  children = "Data contoh. Perubahan hanya tersimpan di browser ini.",
}: {
  children?: ReactNode;
}) {
  return (
    <footer className="demo-note">
      {children}
    </footer>
  );
}
export function Photo({
  src,
  alt,
  className = "",
  priority = false,
}: {
  src?: string;
  alt: string;
  className?: string;
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <img
      className={className}
      src={!src || failed ? "/images/motor-placeholder.webp" : src}
      alt={!src || failed ? "Foto belum tersedia. Gambar ilustrasi placeholder." : alt}
      width="640"
      height="420"
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      data-placeholder={!src || failed}
      onError={() => { if (!failed) setFailed(true); }}
    />
  );
}
export function useAction() {
  const [error, setError] = useState("");
  const action = (fn: () => void) => {
    try {
      setError("");
      fn();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Tidak dapat menyimpan. Coba lagi.",
      );
    }
  };
  return { error, setError, action };
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
  beforeClose,
  closeDisabled = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode | ((close: (force?: boolean) => void) => ReactNode);
  wide?: boolean;
  beforeClose?: () => boolean;
  closeDisabled?: boolean;
}) {
  const [scope] = useState(() => Symbol());
  return <DraftScope.Provider value={scope}>
    <Dialog title={title} onClose={onClose} wide={wide} beforeClose={beforeClose} closeDisabled={closeDisabled}>{children}</Dialog>
  </DraftScope.Provider>;
}

function Dialog({ title, onClose, children, wide, beforeClose, closeDisabled }: Parameters<typeof Modal>[0]) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const pointerStartedOnBackdrop = useRef(false);
  const scope = useContext(DraftScope);
  const id = useId();
  const updateBody = () => document.body.classList.toggle("modal-open", !!document.querySelector("dialog.modal[open]"));

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    closing.current = false;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    updateBody();
    return () => {
      const focused = document.activeElement;
      const restore = focused === document.body || dialog.contains(focused);
      dialog.close();
      updateBody();
      if (!restore) return;
      if (opener?.isConnected && !opener.matches(":disabled") && opener.getClientRects().length) {
        opener.focus({ preventScroll: true });
      } else {
        const fallback = document.querySelector<HTMLElement>("dialog[open] button:not(:disabled)") ??
          document.querySelector<HTMLElement>("main h1[tabindex='-1']") ?? document.querySelector<HTMLElement>("main[tabindex='-1']");
        fallback?.focus({ preventScroll: true });
      }
    };
  }, []);

  function close(force = false) {
    const dialog = ref.current;
    if (!dialog?.open || closing.current) return;
    if (!force && (closeDisabled || (beforeClose ? !beforeClose() :
      [...drafts.values()].includes(scope) && !window.confirm(discardMessage)))) return;
    closing.current = true;
    forgetDraftScope(scope);
    dialog.close();
    updateBody();
    const animations = dialog.getAnimations().filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime));
    // A completed exit must not call an editor's callback after navigation unmounted it.
    let completed = false;
    const finish = () => {
      if (completed) return;
      completed = true;
      if (ref.current === dialog) onClose();
    };
    if (!animations.length) finish();
    else {
      const timer = window.setTimeout(finish, 400);
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        window.clearTimeout(timer);
        finish();
      });
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={`modal ${wide ? "wide" : ""}`}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onPointerDown={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        pointerStartedOnBackdrop.current = event.target === ref.current &&
          (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom);
      }}
      onClick={(event) => {
        const startedOutside = pointerStartedOnBackdrop.current;
        pointerStartedOnBackdrop.current = false;
        if (!startedOutside || event.target !== ref.current || event.detail === 0) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }}
    >
      <div className="modal-header">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Tutup dialog" disabled={closeDisabled} onClick={() => close()}>
          <Icon name="close" />
        </button>
      </div>
      <div className="modal-body">{typeof children === "function" ? children(close) : children}</div>
    </dialog>
  );
}
export function FormModal({
  title,
  onClose,
  children,
  onSubmit,
  submit = "Simpan",
  danger = false,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  onSubmit: (data: FormData) => void | Promise<void>;
  submit?: string;
  danger?: boolean;
  wide?: boolean;
}) {
  const [scope] = useState(() => Symbol());
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const summaryId = useId();
  useDirtyDraft(dirty || busy, scope);

  useLayoutEffect(() => {
    if (!busy && message && form.current?.closest("dialog[open]")) summary.current?.focus();
  }, [busy, message]);

  // Some consumers supply native named controls instead of Field/Select. Link
  // their invalid state to the corresponding error summary rather than omitting it.
  useEffect(() => {
    const cleanups: (() => void)[] = [];
    for (const name of Object.keys(errors)) {
      const control = form.current?.elements.namedItem(name);
      if (!(control instanceof HTMLElement) || control.closest(".field:has(> .field-error)")) continue;
      const previousInvalid = control.getAttribute("aria-invalid");
      const previousDescription = control.getAttribute("aria-describedby");
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-describedby", [previousDescription, `${summaryId}-${name}`].filter(Boolean).join(" "));
      cleanups.push(() => {
        if (previousInvalid === null) control.removeAttribute("aria-invalid");
        else control.setAttribute("aria-invalid", previousInvalid);
        if (previousDescription === null) control.removeAttribute("aria-describedby");
        else control.setAttribute("aria-describedby", previousDescription);
      });
    }
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [errors, summaryId]);

  async function handle(event: FormEvent<HTMLFormElement>, close: (force?: boolean) => void) {
    event.preventDefault();
    if (saving.current) return;
    const data = new FormData(event.currentTarget);
    saving.current = true;
    setBusy(true);
    setMessage("");
    setErrors({});
    try {
      await onSubmit(data);
      setDirty(false);
      close(true);
    } catch (problem) {
      setMessage(problem instanceof Error ? problem.message : "Gagal menyimpan. Coba lagi.");
      if (typeof problem === "object" && problem && "errors" in problem && typeof problem.errors === "object" && problem.errors) {
        const fields = Object.entries(problem.errors).flatMap(([name, value]) =>
          typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string")) ? [[name, value]] : []);
        setErrors(Object.fromEntries(fields));
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <DraftScope.Provider value={scope}>
    <Dialog title={title} onClose={onClose} wide={wide} closeDisabled={busy}>
      {(close: (force?: boolean) => void) => <form ref={form} onSubmit={(event) => void handle(event, close)} onChange={(event) => {
        setDirty(true);
        const field = event.target;
        if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) {
          setErrors((current) => {
            if (!Object.hasOwn(current, field.name)) return current;
            const next = { ...current };
            delete next[field.name];
            return next;
          });
        }
      }}>
        {message && <div className="notice error form-error-summary" role="alert" tabIndex={-1} ref={summary}>
          <p>{message}</p>
          {Object.keys(errors).length > 0 && <ul>{Object.keys(errors).map((name) => {
            const hint = messageFor(errors, name);
            const field = form.current?.elements.namedItem(name);
            return hint && <li id={`${summaryId}-${name}`} key={name}>{field instanceof HTMLElement ? <button type="button" className="form-error-link"
              onClick={() => field.focus()}>{hint}</button> : hint}</li>;
          })}</ul>}
        </div>}
        <fieldset className="form-stack feedback-fields" disabled={busy}>
          <FormErrors.Provider value={errors}>{children}</FormErrors.Provider>
        </fieldset>
        <div className="modal-footer">
          <Button type="button" variant="secondary" onClick={() => close()} disabled={busy}>Batal</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy}>{busy ? "Menyimpan…" : submit}</Button>
        </div>
      </form>}
    </Dialog>
  </DraftScope.Provider>;
}

// The demo is not mounted by the live app. Keep its original link-guard contract.
export function useUnsaved(dirty: boolean) {
  useDraftGuard(dirty);
  useEffect(() => {
    if (!dirty) return;
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#/"]') : null;
      if (link && link.getAttribute("href") !== location.hash && !confirmDraftExit()) event.preventDefault();
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [dirty]);
}
