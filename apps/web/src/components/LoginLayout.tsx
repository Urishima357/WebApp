import { useEffect } from "react";
import type { ReactNode } from "react";
import { Icon } from "./ui.tsx";
import "../styles/login.css";

export function Brand({ dark = false }: { dark?: boolean }) {
  return <div className={`brand${dark ? " dark" : ""}`}>
    <img className="brand-emblem" src="/brand/emblem.png" width="48" height="48" alt="" />
    <span>Garasi Hobby<small>Bengkel · Priok</small></span>
  </div>;
}

type LoginCopy = { title: string; heading: string; intro: string; footer: string };
const staffLogin: LoginCopy = {
  title: "Masuk",
  heading: "Masuk ke Garasi",
  intro: "Khusus tim inti Garasi Hobby. Masuk dengan username dan kata sandi.",
  footer: "Untuk membuat akun, hubungi Owner atau Admin Staf.",
};

export function LoginLayout({ copy = staffLogin, children }: { copy?: LoginCopy; children: ReactNode }) {
  useEffect(() => { document.title = `${copy.title} | Garasi Hobby`; }, [copy.title]);

  return <div className="login-screen">
    <img className="login-backdrop" src="/images/workshop.jpg" width="512" height="279" alt="" fetchPriority="high" />
    <header className="login-header"><Brand /></header>
    <main className="login-form" aria-labelledby="login-title">
      <div className="login-emblem"><Icon name="login-enter" size="2em" /></div>
      <h1 id="login-title">{copy.heading}</h1>
      <p className="login-intro">{copy.intro}</p>
      {children}
      <footer className="login-footer">{copy.footer}</footer>
    </main>
  </div>;
}
