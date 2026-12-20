import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { acceptHashChange, approveHashChange, Button, confirmDraftExit, ErrorMessage, Icon, Page, href } from "../components/ui.tsx";
import { Brand, LoginLayout } from "../components/LoginLayout.tsx";
import { Operations, RequestError, SessionExpired, request, sections, setSessionContext } from "../features/Operations.tsx";
import type { Section, Session } from "../features/Operations.tsx";
import { AuditHistory } from "../features/AuditHistory.tsx";
import { StaffAccounts } from "../features/StaffAccounts.tsx";
import { ShowroomCatalog } from "../features/ShowroomCatalog.tsx";
import { useTheme } from "../lib/theme.ts";
import type { Theme } from "../lib/theme.ts";
import "../styles/operations.css";
import "../styles/workspace-theme.css";

const roleLabels: Record<string, string> = { owner: "Owner", admin: "Admin Staf", bengkel: "Staf bengkel", gudang: "Staf gudang" };
type NavigationSection = Section | "audit";
const audit = { label: "Riwayat aktivitas", icon: "shield" };
const sectionKeys = Object.keys(sections) as Section[];
const currentRoute = (hash = location.hash) => hash.startsWith("#/") ? hash.slice(2) : "";
const navigationGroups: { label: string; keys: NavigationSection[] }[] = [
  { label: "Operasional", keys: ["ringkasan", "bengkel", "showroom", "stok", "penerimaan"] },
  { label: "Keuangan", keys: ["pengeluaran"] },
  { label: "Data Bengkel", keys: ["pelanggan", "supplier", "katalog"] },
  { label: "Administrasi", keys: ["akun-staf", "audit"] },
];

const routeStateKey = "garasi_route_index";
function routeIndex(): number | undefined {
  const value: unknown = history.state?.[routeStateKey];
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

function useRoute() {
  const [route, setRoute] = useState(currentRoute);
  const previousHash = useRef(location.hash);
  const replaceRoute = useCallback((next: string) => {
    previousHash.current = href(`/${next}`);
    history.replaceState(history.state, "", previousHash.current);
    setRoute(next);
  }, []);

  useEffect(() => {
    let current = routeIndex() ?? 0;
    history.replaceState({ ...history.state, [routeStateKey]: current }, "");
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#/"]') : null;
      const hash = link?.getAttribute("href");
      if (hash && hash !== location.hash && !link?.hasAttribute("download") && (!link?.target || link.target === "_self") && !approveHashChange(hash)) event.preventDefault();
    };
    const change = () => {
      const hash = location.hash;
      const target = routeIndex();
      if (hash === previousHash.current) {
        if (target !== undefined) current = target;
        return;
      }
      // Traversal updates the URL first. Restore the exact entry if the user stays;
      // never undo the editor or create a new history entry on cancellation.
      if (!acceptHashChange(hash)) {
        if (target !== undefined && target !== current) history.go(current - target);
        else history.replaceState({ ...history.state, [routeStateKey]: current }, "", previousHash.current || location.pathname + location.search);
        return;
      }
      current = target ?? current + 1;
      history.replaceState({ ...history.state, [routeStateKey]: current }, "");
      previousHash.current = hash;
      document.documentElement.dataset.navigation = "page";
      setRoute(currentRoute(hash));
      window.scrollTo(0, 0);
    };
    document.addEventListener("click", click);
    window.addEventListener("hashchange", change);
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener("hashchange", change);
    };
  }, []);
  return [route, replaceRoute] as const;
}

const sessionSignal = "garasi:session-change";
const sessionEnded = "Sesi berakhir. Silakan masuk kembali.";
const logoutUnconfirmed = "Keluar belum dikonfirmasi server. Periksa koneksi, lalu coba keluar lagi.";
const sessionChanged = "Sesi di browser ini telah berubah. Muat ulang untuk membuka sesi yang sekarang.";
const probeInterval = 30_000;
type SessionTask = { controller: AbortController; method: "GET" | "POST" | "DELETE" };

function publishSessionChange() {
  // A notification only. Never put session tokens, identity or forms in storage.
  try { localStorage.setItem(sessionSignal, `${Date.now()}-${Math.random()}`); } catch { /* Focus and polling still verify the cookie. */ }
}

function validSession(value: Session | undefined): value is Session {
  return !!value?.csrf && Number.isFinite(value.lifetime_minutes) && value.lifetime_minutes > 0 &&
    Number.isFinite(value.remaining_seconds) && (value.user === null || Number.isSafeInteger(value.user?.id));
}

function sameSession(expected: Session | undefined, incoming: Session) {
  return !!expected?.user && expected.csrf === incoming.csrf && expected.user.id === incoming.user?.id &&
    expected.user.role === incoming.user.role && expected.user.canWork === incoming.user.canWork && expected.user.canReceive === incoming.user.canReceive;
}

function usePilotSession() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [masked, setMasked] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const active = useRef<Session | undefined>(undefined);
  const task = useRef<SessionTask | undefined>(undefined);
  const epoch = useRef(0);
  const logoutToken = useRef("");
  const allowRestore = useRef(true);
  const deadline = useRef(Infinity);
  const nextProbe = useRef(0);
  const privateView = useRef(false);
  const lastFocus = useRef<HTMLElement>(null);
  const signedIn = !!session?.user;

  const mask = useCallback(() => {
    if (privateView.current) return;
    const focused = document.activeElement;
    lastFocus.current = focused instanceof HTMLElement && focused.closest(".operations-shell") ? focused : null;
    privateView.current = true;
    document.documentElement.setAttribute("data-session-private", "");
    setMasked(true);
  }, []);

  const reveal = useCallback(() => {
    if (!privateView.current) return;
    const focused = lastFocus.current;
    lastFocus.current = null;
    privateView.current = false;
    document.documentElement.removeAttribute("data-session-private");
    setMasked(false);
    if (focused) requestAnimationFrame(() => {
      if (!privateView.current && active.current?.user && focused.isConnected &&
          (document.activeElement === document.body || document.activeElement?.closest(".session-shield"))) focused.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    if (!signedIn) reveal();
  }, [signedIn, masked, reveal]);

  const apply = useCallback((value?: Session) => {
    active.current = value;
    setSessionContext(value?.user ? value.csrf : "");
    epoch.current++;
    setSession(value);
  }, []);

  const begin = useCallback((method: SessionTask["method"]) => {
    task.current?.controller.abort();
    const next = { controller: new AbortController(), method };
    task.current = next;
    return next;
  }, []);

  const sample = useCallback((reported: Session, since: number) => {
    const seconds = Math.max(0, Math.min(reported.remaining_seconds, reported.lifetime_minutes * 60));
    const now = Date.now();
    deadline.current = since + seconds * 1000;
    nextProbe.current = Math.max(now + 1000, Math.min(now + probeInterval, deadline.current));
  }, []);

  const read = useCallback(async (force = false, notice?: string) => {
    // Do not race a session probe against a cookie-changing request in this tab.
    if (task.current && (!force || task.current.method !== "GET")) return;
    const expected = active.current;
    const mode = allowRestore.current ? "initial" : expected?.user ? "verify" : "guest";
    const requestTask = begin("GET");
    if (!expected?.user) setChecking(true);
    if (!expected?.user || privateView.current) {
      setFieldErrors({});
      setError(notice ?? "");
      if (!expected?.user) setBlocked(false);
    }
    setBusy(false);
    const since = Date.now();
    try {
      const fresh = await request<Session>("session", "GET", "", undefined, requestTask.controller.signal);
      if (task.current !== requestTask) return;
      if (!validSession(fresh)) throw new Error("Sesi tidak dapat dibaca. Coba lagi.");
      allowRestore.current = false;
      if (fresh.user) {
        if (mode === "initial" || (mode === "verify" && sameSession(expected, fresh))) {
          sample(fresh, since);
          if (mode === "initial") apply(fresh);
          if (Date.now() < deadline.current && document.visibilityState === "visible") reveal();
          else mask();
        } else if (!logoutToken.current || fresh.csrf !== logoutToken.current) {
          apply();
          logoutToken.current = "";
          setLogoutPending(false);
          setBlocked(true);
          setError(sessionChanged);
        } else {
          setError(logoutUnconfirmed);
        }
      } else {
        apply(fresh);
        logoutToken.current = "";
        setLogoutPending(false);
        setBlocked(false);
        if (expected?.user) setError(sessionEnded);
        else if (notice === logoutUnconfirmed) setError("");
      }
    } catch (problem) {
      if (task.current === requestTask) {
        nextProbe.current = Date.now() + probeInterval;
        if (!expected?.user || privateView.current) setError((problem as Error).message);
      }
    } finally {
      if (task.current === requestTask) {
        task.current = undefined;
        setChecking(false);
      }
    }
  }, [apply, begin, mask, reveal, sample]);

  useEffect(() => {
    void read(true);
    return () => {
      task.current?.controller.abort();
      task.current = undefined;
      document.documentElement.removeAttribute("data-session-private");
    };
  }, [read]);

  const expireEpoch = epoch.current;
  const expire = useCallback(() => {
    if (!active.current?.user || epoch.current !== expireEpoch) return;
    mask();
    apply();
    void read(true, sessionEnded);
  }, [apply, expireEpoch, mask, read]);

  useEffect(() => {
    let returnCheck: number | undefined;
    const verify = () => {
      if (!active.current?.user || document.visibilityState !== "visible") return;
      mask();
      // Focus, visibility and page restore may all fire for the same return.
      // Coalesce them, but never reuse a probe started before the tab was hidden.
      window.clearTimeout(returnCheck);
      returnCheck = window.setTimeout(() => void read(true), 0);
    };
    const visibility = () => {
      if (document.visibilityState === "hidden" && active.current?.user) mask();
      else verify();
    };
    const leave = () => { if (active.current?.user) mask(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) verify(); };
      const changed = (event: StorageEvent) => {
      if (event.key !== sessionSignal) return;
      window.clearTimeout(returnCheck);
      if (active.current?.user) mask();
      // The request may still complete and change the cookie. Discard its result
      // and verify the current cookie before showing any authenticated data.
      if (task.current?.method === "POST" || task.current?.method === "DELETE") {
        task.current.controller.abort();
        task.current = undefined;
        allowRestore.current = false;
        apply();
      } else if (!active.current?.user && !allowRestore.current) apply();
      void read(true);
    };
    const timer = window.setInterval(() => {
      if (!active.current?.user || document.visibilityState !== "visible") return;
      if (Date.now() >= deadline.current) mask();
      if (Date.now() >= nextProbe.current) void read();
    }, 1000);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", verify);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    window.addEventListener("storage", changed);
    return () => {
      window.clearTimeout(returnCheck);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", verify);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("storage", changed);
    };
  }, [apply, mask, read]);

  async function change(method: "POST" | "DELETE", token: string, data?: object) {
    if (!token || (task.current && task.current.method !== "GET")) return;
    const requestTask = begin(method);
    if (method === "DELETE") {
      logoutToken.current = token;
      setLogoutPending(true);
      mask();
      apply();
    }
    setError("");
    setFieldErrors({});
    setBusy(true);
    try {
      const since = Date.now();
      const result = await request<Session>("session", method, token, data, requestTask.controller.signal);
      if (task.current !== requestTask) return;
      if (!validSession(result) || (method === "POST" ? !result.user : !!result.user)) {
        throw new SessionExpired(sessionEnded);
      }
      sample(result, since);
      apply(result);
      if (result.user && (document.visibilityState !== "visible" || Date.now() >= deadline.current)) mask();
      else if (result.user) reveal();
      logoutToken.current = "";
      setLogoutPending(false);
      publishSessionChange();
    } catch (problem) {
      if (task.current !== requestTask) return;
      if (problem instanceof SessionExpired) {
        task.current = undefined;
        apply();
        void read(true, sessionEnded);
      } else if (method === "DELETE") {
        task.current = undefined;
        void read(true, logoutUnconfirmed);
      } else {
        setError((problem as Error).message);
        if (problem instanceof RequestError) setFieldErrors(problem.errors);
        // A dropped login response may have changed the cookie. Do not adopt it implicitly.
      }
    } finally {
      if (task.current === requestTask) {
        task.current = undefined;
        setBusy(false);
        setChecking(false);
      }
    }
  }

  return {
    session, error, fieldErrors, busy, checking, blocked, masked, logoutPending, expire,
    retry: () => logoutToken.current ? void change("DELETE", logoutToken.current) : void read(true),
    submit: (form: FormData) => void change("POST", active.current?.csrf ?? "", {
      username: String(form.get("username") ?? "").trim(), password: form.get("password"),
    }),
    signOut: () => {
      if (active.current?.user && confirmDraftExit()) void change("DELETE", active.current.csrf);
    },
  };
}

export default function App() {
  const [route, replaceRoute] = useRoute();
  const { theme, toggle: toggleTheme } = useTheme();
  const { session, error, fieldErrors, busy, checking, blocked, masked, logoutPending, retry, submit, signOut, expire } = usePilotSession();
  const authTransition = useRef(false);
  const [railDismissed, setRailDismissed] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const account = session?.user;
  const allowed: NavigationSection[] = account ? sectionKeys.filter((key) => sections[key].allowed(account)) : [];
  if (account?.role === "owner") allowed.push("audit");
  const showroomId = /^showroom\/([1-9]\d*)$/.exec(route)?.[1];
  const workId = /^bengkel\/([1-9]\d*)$/.exec(route)?.[1];
  const newExpense = route === "pengeluaran/baru";
  const routeSection = showroomId ? "showroom" : workId ? "bengkel" : newExpense ? "pengeluaran" : route;
  const section = allowed.find((key) => key === routeSection) ?? allowed[0];
  const more = route === "lainnya";
  const signedIn = Boolean(account);
  useLayoutEffect(() => { if (signedIn) authTransition.current = true; }, [signedIn]);

  useEffect(() => {
    if (!signedIn) {
      setRailDismissed(false);
      return;
    }
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]") &&
          rail.current?.matches(":hover, :has(:focus-visible)")) {
        setRailDismissed(true);
      }
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [signedIn]);

  // Keep authorized deep links through login. An unavailable route never mounts a module.
  useEffect(() => {
    if (account && section && routeSection !== section && !more) replaceRoute(section);
  }, [account, routeSection, section, more, replaceRoute]);

  if (!session || !account) {
    return <Login ready={!!session && !session.user && !blocked && !logoutPending} loading={checking || (logoutPending && busy)}
      busy={busy} error={error} fieldErrors={fieldErrors} blocked={blocked} logoutPending={logoutPending} retry={retry} submit={submit}
      recoverFocus={authTransition.current} />;
  }

  const navLink = (key: NavigationSection, showChevron = false) => {
    const { label, icon } = key === "audit" ? audit : sections[key];
    const active = !more && section === key;
    return <a key={key} href={href("/" + key)} className={active ? "selected" : ""}
      aria-current={active ? "page" : undefined} title={label}>
      <Icon name={icon} size={21} /><span>{label}</span>
      {showChevron && <span className="ops-more-chevron"><Icon name="chevron" size={16} /></span>}
    </a>;
  };
  const role = roleLabels[account.role] ?? account.role;
  const mobile = allowed.filter((key) => key !== "showroom").slice(0, 3);
  const mobileMoreCurrent = more ? "page" : mobile.some((key) => key === section) ? undefined : "location";
  const groups = navigationGroups.map(({ label, keys }) => ({ label, keys: keys.filter((key) => allowed.includes(key)) }))
    .filter(({ keys }) => keys.length);

  return <>
    <div inert={masked || undefined} className="app-shell atelier operations-shell dashboard-workspace" data-theme={theme}>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        document.getElementById("main-content")?.focus();
      }}>Lewati ke konten</a>
      <aside className="sidebar operations-sidebar" ref={rail} data-dismissed={railDismissed || undefined}
        onPointerEnter={() => setRailDismissed(false)} onFocus={() => setRailDismissed(false)}>
        <header><Brand /></header>
        <nav aria-label="Navigasi utama" className="ops-nav-groups">
          {groups.map(({ label, keys }) => <div className="ops-nav-group" key={label}>
            <span className="nav-caption">{label}</span>{keys.map((key) => navLink(key))}
          </div>)}
        </nav>
        <footer className="sidebar-bottom">
          <div className="operations-identity"><span className="ops-identity-icon"><Icon name="users" size={19} /></span>
            <div><strong>{account.name}</strong><small>{role}</small></div>
          </div>
          <Button type="button" icon="logout" className="full" variant="ghost" onClick={signOut}>
            <span className="board-logout-label">Keluar</span>
          </Button>
        </footer>
      </aside>
      <div className="workspace">
        <header className="workspace-header">
          <div className="operations-mobile-header"><Brand dark /></div>
          <div className="workspace-tools"><ThemeButton theme={theme} toggle={toggleTheme} /></div>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          {more ? <Page title="Lainnya" icon="more" subtitle={`${account.name} · ${role}`}>
            <div className="more-menu ops-more-menu">
              {groups.map(({ label, keys }) => <section key={label}><h2>{label}</h2>{keys.map((key) => navLink(key, true))}</section>)}
              <Button type="button" icon="logout" variant="secondary" onClick={signOut}>Keluar</Button>
            </div>
          </Page> : <div className="route-view">
            {section === "akun-staf" ? <StaffAccounts key={account.id} owner={account.role === "owner"} csrf={session.csrf} onExpired={expire} /> :
              section === "audit" ? <AuditHistory csrf={session.csrf} onExpired={expire} /> :
                section === "showroom" ? <ShowroomCatalog csrf={session.csrf} accountId={account.id} id={showroomId} onExpired={expire} /> :
                  <Operations key={section} section={section} session={session} account={account} workId={workId} onExpired={expire} theme={theme}
                    expenseEditor={newExpense} closeExpenseEditor={() => replaceRoute("pengeluaran")} />}
          </div>}
        </main>
      </div>
      <nav className="bottom-nav operations-bottom-nav" aria-label="Navigasi mobile">
        {mobile.map((key) => navLink(key))}
        <a href={href("/lainnya")} className={mobileMoreCurrent ? "selected" : ""} aria-current={mobileMoreCurrent}>
          <Icon name="more" /><span>Lainnya</span>
        </a>
      </nav>
    </div>
    {masked && <SessionShield error={error} retry={retry} />}
  </>;
}

function SessionShield({ error, retry }: { error: string; retry: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useEffect(() => { if (error) button.current?.focus(); }, [error]);
  return <dialog ref={ref} className="session-shield" aria-labelledby="session-title"
    onCancel={(event) => event.preventDefault()}>
    <h2 id="session-title">Memeriksa sesi</h2>
    <div role="status">{error ? "Data bengkel disembunyikan sampai sesi dapat diperiksa." : "Tunggu sebentar…"}</div>
    <ErrorMessage error={error} />
    {error && <button ref={button} type="button" className="button primary" onClick={retry}>Periksa lagi</button>}
  </dialog>;
}

function ThemeButton({ theme, toggle }: { theme: Theme; toggle: () => void }) {
  return <Button type="button" variant="secondary" className="theme-switch" aria-label="Mode gelap" aria-pressed={theme === "dark"} onClick={toggle}>
    <span className="theme-switch-track" aria-hidden="true"><i /></span>Mode gelap
  </Button>;
}

function Login({ ready, loading, busy, error, fieldErrors, blocked, logoutPending, retry, submit, recoverFocus }: {
  ready: boolean; loading: boolean; busy: boolean; error: string; fieldErrors: Record<string, string[]>;
  blocked: boolean; logoutPending: boolean; retry: () => void; submit: (form: FormData) => void; recoverFocus: boolean;
}) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const usernameId = useId();
  const passwordId = useId();
  const form = useRef<HTMLFormElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const retryRequested = useRef(false);
  const submitted = useRef(false);
  const usernameError = fieldErrors.username?.join(" ");
  const passwordError = fieldErrors.password?.join(" ");
  const visibilityLabel = passwordVisible ? "Sembunyikan" : "Tampilkan";

  useEffect(() => {
    if (busy || loading) return;
    if (submitted.current && error) {
      submitted.current = false;
      (usernameError ? username.current : passwordError ? password.current : form.current?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? retryButton.current)?.focus();
    } else if (retryRequested.current || (recoverFocus && document.activeElement === document.body)) {
      retryRequested.current = false;
      (ready ? username.current : retryButton.current)?.focus();
    }
  }, [busy, loading, ready, error, usernameError, passwordError, recoverFocus]);

  return <LoginLayout>
    {!ready ? <div className="login-state">
      <ErrorMessage error={error} />
      {loading && <p role="status">{logoutPending ? "Mengakhiri sesi…" : "Memeriksa sesi…"}</p>}
      {!loading && <button ref={retryButton} type="button" className="button full" onClick={() => {
        if (blocked) location.reload();
        else { retryRequested.current = true; retry(); }
      }}>{blocked ? "Muat ulang" : logoutPending ? "Coba keluar lagi" : "Coba lagi"}</button>}
    </div> : <form ref={form} aria-labelledby="login-title" onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      submitted.current = true;
      setPasswordVisible(false);
      submit(new FormData(event.currentTarget));
    }}>
      <div className="login-field">
        <input ref={username} id={usernameId} name="username" type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off"
          aria-invalid={!!usernameError || undefined} aria-describedby={usernameError ? `${usernameId}-error` : undefined}
          spellCheck={false} maxLength={32} required readOnly={busy} placeholder=" " />
        <label htmlFor={usernameId}><Icon name="users" size="1.4em" /><span>Username</span></label>
      </div>
      {usernameError && <p id={`${usernameId}-error`} className="field-error" role="alert">{usernameError}</p>}
      <div className="login-field login-password">
        <input ref={password} id={passwordId} name="password" type={passwordVisible ? "text" : "password"}
          aria-invalid={!!passwordError || undefined} aria-describedby={passwordError ? `${passwordId}-error` : undefined}
          autoComplete="current-password" autoCapitalize="none" spellCheck={false} maxLength={72} required readOnly={busy} placeholder=" " />
        <label htmlFor={passwordId}><Icon name="login-lock" size="1.4em" /><span>Kata sandi</span></label>
        <button type="button" className="login-password-toggle" aria-label={`${visibilityLabel} kata sandi`}
          aria-controls={passwordId} disabled={busy} onClick={() => setPasswordVisible((visible) => !visible)}>
          <Icon name={passwordVisible ? "login-eye" : "login-eye-off"} size="1.4em" />
        </button>
      </div>
      {passwordError && <p id={`${passwordId}-error`} className="field-error" role="alert">{passwordError}</p>}
      <details className="login-help">
        <summary>Lupa kata sandi?</summary>
        <p>Minta Owner mengatur ulang kata sandi akun stafmu.</p>
      </details>
      {(!error || (error !== fieldErrors.username?.[0] && error !== fieldErrors.password?.[0])) && <ErrorMessage error={error} />}
      <button type="submit" className="button full" disabled={busy}>{busy ? "Memeriksa akun…" : "Masuk"}</button>
      <p className="sr-only" role="status">{busy ? "Memeriksa akun…" : ""}</p>
    </form>}
  </LoginLayout>;
}
