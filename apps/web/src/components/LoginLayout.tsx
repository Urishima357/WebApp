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

export function LoginLayout({ demo = false, children }: { demo?: boolean; children: ReactNode }) {
  useEffect(() => { document.title = `${demo ? "Masuk demo" : "Masuk"} | Garasi Hobby`; }, [demo]);

  return <div className="login-screen">
    <img className="login-backdrop" src="/images/workshop.jpg" width="512" height="279" alt="" fetchPriority="high" />
    <header className="login-header"><Brand /></header>
    <main className="login-form" aria-labelledby="login-title">
      <div className="login-emblem"><Icon name="login-enter" size="2em" /></div>
      <h1 id="login-title">{demo ? "Masuk demo" : "Masuk ke Garasi"}</h1>
      <p className="login-intro">{demo
        ? "Pilih akun untuk melihat cara kerja aplikasi dengan data contoh."
        : "Gunakan akun staf untuk mengelola servis motor dan stok suku cadang."}</p>
      {children}
      <footer className="login-footer">{demo
        ? "Perubahan hanya tersimpan di browser ini."
        : "Butuh akun? Hubungi pengelola Garasi Hobby."}</footer>
    </main>
  </div>;
}
