import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ErrorMessage, Icon, Page, href } from "../components/ui.tsx";
import { Brand, LoginLayout } from "../components/LoginLayout.tsx";
import { Operations, SessionExpired, request, sections } from "../features/Operations.tsx";
import type { Section, Session } from "../features/Operations.tsx";
import { StaffAccounts } from "../features/StaffAccounts.tsx";
import { ShowroomCatalog } from "../features/ShowroomCatalog.tsx";
import "../styles/operations.css";
import "../styles/workspace-theme.css";

const roleLabels: Record<string, string> = { owner: "Owner", bengkel: "Staf bengkel", gudang: "Staf gudang" };
const sectionKeys = Object.keys(sections) as Section[];
const currentRoute = () => location.hash.startsWith("#/") ? location.hash.slice(2) : "";
const navigationGroups: { label: string; keys: Section[] }[] = [
  { label: "Operasional", keys: ["ringkasan", "bengkel", "showroom", "stok", "penerimaan"] },
  { label: "Data Bengkel", keys: ["pelanggan", "supplier", "katalog"] },
  { label: "Administrasi", keys: ["akun-staf"] },
];

function useRoute() {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const change = () => {
      document.documentElement.dataset.navigation = "page";
      setRoute(currentRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return [route, setRoute] as const;
}

export default function App() {
  const [route, setRoute] = useRoute();
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [railDismissed, setRailDismissed] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const working = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void request<Session>("session", "GET", "", undefined, controller.signal)
      .then((active) => { if (!controller.signal.aborted) setSession(active); })
      .catch((problem: Error) => { if (!controller.signal.aborted) setError(problem.message); })
      .finally(() => { if (!controller.signal.aborted) setCheckingSession(false); });
    return () => controller.abort();
  }, [attempt]);

  const expire = useCallback(() => {
    setSession(undefined);
    setCheckingSession(true);
    setError("Sesi berakhir. Silakan masuk kembali.");
    setAttempt((previous) => previous + 1);
  }, []);

  async function changeSession(method: "POST" | "DELETE", data?: object) {
    if (working.current || !session) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      setSession(await request<Session>("session", method, session.csrf, data));
    } catch (problem) {
      if (problem instanceof SessionExpired) expire();
      else setError((problem as Error).message);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const account = session?.user;
  const allowed = account ? sectionKeys.filter((key) => sections[key].allowed(account)) : [];
  const showroomId = /^showroom\/([1-9]\d*)$/.exec(route)?.[1];
  const routeSection = showroomId ? "showroom" : route;
  const section = allowed.find((key) => key === routeSection) ?? allowed[0];
  const more = route === "lainnya";
  const summaryBoard = !more && section === "ringkasan";
  const signedIn = Boolean(account);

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

  // Unavailable routes have no separate UI; keep valid deep links through login.
  useEffect(() => {
    if (!location.hash) return;
    if (account && section && routeSection !== section && !more) {
      history.replaceState(null, "", href("/" + section));
      setRoute(section);
    } else if (!account && !more && !sectionKeys.some((key) => key === routeSection)) {
      history.replaceState(null, "", location.pathname + location.search);
      setRoute("");
    }
  }, [account, routeSection, section, more, setRoute]);

  if (!session || !account) {
    return <Login ready={!!session} loading={checkingSession} busy={busy} error={error}
      retry={() => { setCheckingSession(true); setError(""); setAttempt((previous) => previous + 1); }}
      submit={(form) => void changeSession("POST", {
        email: String(form.get("email") ?? "").trim(), password: form.get("password"),
      })} />;
  }

  const navLink = (key: Section, showChevron = false) => (
    <a key={key} href={href("/" + key)} className={!more && section === key ? "selected" : ""}
      aria-current={!more && section === key ? "page" : undefined} title={sections[key].label}>
      <Icon name={sections[key].icon} size={21} /><span>{sections[key].label}</span>
      {showChevron && <span className="ops-more-chevron"><Icon name="chevron" size={16} /></span>}
    </a>
  );
  const signOut = () => void changeSession("DELETE");
  const role = roleLabels[account.role] ?? account.role;
  const mobile = allowed.filter((key) => key !== "showroom").slice(0, 3);
  const groups = navigationGroups.map(({ label, keys }) => ({ label, keys: keys.filter((key) => allowed.includes(key)) }))
    .filter(({ keys }) => keys.length);

  return <div className={`app-shell atelier operations-shell brown-gold${summaryBoard ? " owner-board" : ""}`}>
    <a className="skip-link" href="#main-content" onClick={(event) => {
      event.preventDefault();
      document.getElementById("main-content")?.focus();
    }}>Lewati ke konten</a>
    <aside className="sidebar operations-sidebar" ref={rail} data-dismissed={railDismissed || undefined}
      onPointerEnter={() => setRailDismissed(false)} onFocus={() => setRailDismissed(false)}>
      <Brand />
      <nav aria-label="Navigasi utama" className="ops-nav-groups">
        {groups.map(({ label, keys }) => <div className="ops-nav-group" key={label}>
          <span className="nav-caption">{label}</span>{keys.map((key) => navLink(key))}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="operations-identity"><span className="ops-identity-icon"><Icon name="users" size={19} /></span>
          <div><strong>{account.name}</strong><small>{role}</small></div>
        </div>
        <Button type="button" icon="logout" className="full" variant="ghost" disabled={busy} onClick={signOut}>
          <span className="board-logout-label">{busy ? "Keluar…" : "Keluar"}</span>
        </Button>
      </div>
    </aside>
    <div className="workspace">
      <header className="operations-mobile-header"><Brand dark /></header>
      <main id="main-content" className="main-content" tabIndex={-1}>
        <ErrorMessage error={error} />
        {more ? <Page title="Lainnya" icon="more" subtitle={`${account.name} · ${role}`}>
          <div className="more-menu ops-more-menu">
            {groups.map(({ label, keys }) => <section key={label}><h2>{label}</h2>{keys.map((key) => navLink(key, true))}</section>)}
            <Button type="button" icon="logout" variant="secondary" disabled={busy} onClick={signOut}>
              {busy ? "Keluar…" : "Keluar"}
            </Button>
          </div>
        </Page> : <div className="route-view">
          {section === "akun-staf" ? <StaffAccounts csrf={session.csrf} onExpired={expire} /> :
            section === "showroom" ? <ShowroomCatalog csrf={session.csrf} id={showroomId} onExpired={expire} /> :
              <Operations key={section} section={section} session={session} account={account} onExpired={expire} />}
        </div>}
      </main>
    </div>
    <nav className="bottom-nav operations-bottom-nav" aria-label="Navigasi mobile">
      {mobile.map((key) => navLink(key))}
      <a href={href("/lainnya")} className={more ? "selected" : ""} aria-current={more ? "page" : undefined}>
        <Icon name="more" /><span>Lainnya</span>
      </a>
    </nav>
  </div>;
}

function Login({ ready, loading, busy, error, retry, submit }: {
  ready: boolean; loading: boolean; busy: boolean; error: string;
  retry: () => void; submit: (form: FormData) => void;
}) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const emailId = useId();
  const passwordId = useId();
  const form = useRef<HTMLFormElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const retryRequested = useRef(false);
  const visibilityLabel = passwordVisible ? "Sembunyikan" : "Tampilkan";

  useEffect(() => {
    if (loading || !retryRequested.current) return;
    retryRequested.current = false;
    if (ready) form.current?.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
    else retryButton.current?.focus();
  }, [loading, ready]);

  return <LoginLayout>
    {!ready ? <div className="login-state">
      <ErrorMessage error={error} />
      <p role="status">{loading ? "Memeriksa sesi…" : ""}</p>
      {!loading && <button ref={retryButton} type="button" className="button full" onClick={() => {
        retryRequested.current = true;
        retry();
      }}>Coba lagi</button>}
    </div> : <form ref={form} aria-labelledby="login-title" onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      setPasswordVisible(false);
      submit(new FormData(event.currentTarget));
    }}>
      <div className="login-field">
        <input id={emailId} name="email" type="email" autoComplete="username" autoCapitalize="none"
          spellCheck={false} maxLength={255} required readOnly={busy} placeholder=" " />
        <label htmlFor={emailId}><Icon name="login-mail" size="1.4em" /><span>Email</span></label>
      </div>
      <div className="login-field login-password">
        <input id={passwordId} name="password" type={passwordVisible ? "text" : "password"}
          autoComplete="current-password" autoCapitalize="none" spellCheck={false} maxLength={72} required readOnly={busy} placeholder=" " />
        <label htmlFor={passwordId}><Icon name="login-lock" size="1.4em" /><span>Kata sandi</span></label>
        <button type="button" className="login-password-toggle" aria-label={`${visibilityLabel} kata sandi`}
          aria-controls={passwordId} disabled={busy} onClick={() => setPasswordVisible((visible) => !visible)}>
          <Icon name={passwordVisible ? "login-eye" : "login-eye-off"} size="1.4em" />
        </button>
      </div>
      <details className="login-help">
        <summary>Lupa kata sandi?</summary>
        <p>Hubungi pengelola Garasi Hobby untuk bantuan masuk.</p>
      </details>
      <ErrorMessage error={error} />
      <button type="submit" className="button full" disabled={busy}>{busy ? "Memeriksa akun…" : "Masuk"}</button>
      <p className="sr-only" role="status">{busy ? "Memeriksa akun…" : ""}</p>
    </form>}
  </LoginLayout>;
}
