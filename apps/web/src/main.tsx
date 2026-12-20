import { Component, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import App from "./app/App.tsx";
import "./styles/global.css";
import "./styles/feedback.css";
import "./styles/theme.css";

function RemoveStartup() {
  useLayoutEffect(() => { document.getElementById("app-startup")?.remove(); }, []);
  return null;
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: boolean }
> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <main className="fatal-error">
        <h1>Halaman tidak dapat dimuat</h1>
        <p>Data tersimpan tidak dihapus. Muat ulang untuk mencoba kembali.</p>
        <button type="button" className="button" onClick={() => location.reload()}>Muat ulang</button>
      </main>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RemoveStartup />
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
