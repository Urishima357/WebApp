import { useEffect, useState } from "react";
import { MasterData } from "./MasterData.tsx";
import { Receipts } from "./Receipts.tsx";
import { WorkOrders } from "./WorkOrders.tsx";
import { WorkshopSummary } from "./WorkshopSummary.tsx";
import type { Summary } from "./WorkshopSummary.tsx";
import type { Theme } from "../lib/theme.ts";
import { readFinancialDays } from "../lib/finance.ts";
import { Expenses } from "./Expenses.tsx";
import "../styles/operations-records.css";

export type Account = { id: number; name: string; role: string; canWork: boolean; canReceive: boolean };
export type Session = { csrf: string; user: Account | null; lifetime_minutes: number; remaining_seconds: number };

const api = "/pilot/api/";
const unavailable = "Server Garasi Hobby belum dapat dihubungi. Periksa koneksi, lalu coba lagi.";
const invalid = "Periksa kembali isian yang ditandai.";
const unknownResult = "Hasil penyimpanan belum diketahui. Periksa daftar sebelum mencoba lagi.";

// A module request belongs to the identity that opened that workspace, even when another tab signs in.
let workspaceToken = "";
export function setSessionContext(token: string) { workspaceToken = token; }

export class SessionExpired extends Error {}
export class RequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly errors: Record<string, string[]> = {}) {
    super(message);
  }
}

function publicMessage(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const message = value.trim();
  if (!message || message.length > 360 || /[\u0000-\u001f\u007f<>]|sqlstate|stack trace|exception|validation\.|[A-Z]:[\\/]|(?:^|\s)\/\S+\.(?:php|log)/i.test(message)) return;
  return message;
}

function resultError(status: number, body: unknown): RequestError {
  if (status === 422 || status === 409) {
    const result = body && typeof body === "object" ? body as { message?: unknown; errors?: unknown } : {};
    const errors: Record<string, string[]> = Object.create(null);
    if (result.errors && typeof result.errors === "object" && !Array.isArray(result.errors)) {
      for (const [field, messages] of Object.entries(result.errors)) {
        if (!/^[a-z][a-z\d_.-]{0,79}$/i.test(field) || !Array.isArray(messages) || !messages.length) continue;
        errors[field] = messages.slice(0, 3).map((item) => {
          const message = publicMessage(item);
          return message && !/^The\s|^validation\.|^These credentials/i.test(message) ? message : "Periksa kembali nilai ini.";
        });
      }
    }
    const message = publicMessage(result.message);
    const localized = message && !/^(?:The\s|Conflict\.?$|Validation\s|Unprocessable\s)/i.test(message);
    return new RequestError(status === 422
      ? Object.values(errors)[0]?.[0] ?? (localized ? message : invalid)
      : localized ? message : "Data bertentangan dengan perubahan lain. Muat ulang dan tinjau sebelum mencoba lagi.", status, errors);
  }
  const messages: Record<number, string> = {
    400: "Permintaan tidak valid. Periksa isian dan coba lagi.",
    403: "Akun ini tidak memiliki akses untuk tindakan tersebut.",
    404: "Data tidak ditemukan atau sudah tidak tersedia.",
    413: "Berkas atau isian terlalu besar untuk dikirim.",
    429: "Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.",
  };
  return new RequestError(messages[status] ?? (status >= 500 ? unavailable : "Permintaan tidak berhasil. Coba lagi."), status);
}

export async function request<T>(path: string, method = "GET", csrf = "", data?: object | FormData, signal?: AbortSignal): Promise<T> {
  const cancelled = () => new DOMException("Permintaan dibatalkan.", "AbortError");
  if (signal?.aborted) throw cancelled();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const reading = method.toUpperCase() === "GET";
  const context = path === "session" ? null : workspaceToken;
  const token = csrf || context;
  const timeout = window.setTimeout(abort, reading ? 15000 : 30000);
  try {
    const json = data !== undefined && !(data instanceof FormData);
    const response = await fetch(api + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(token ? { "X-CSRF-TOKEN": token } : {}),
        ...(json ? { "Content-Type": "application/json" } : {}),
      },
      body: json ? JSON.stringify(data) : data as FormData | undefined,
    });
    if (response.status === 419 || response.status === 401) {
      throw new SessionExpired("Sesi berakhir. Silakan masuk kembali.");
    }
    if (response.status === 204) return undefined as T;
    if (!response.ok && response.status !== 409 && response.status !== 422) {
      if (!reading && response.status >= 500) throw new RequestError(unknownResult, response.status);
      throw resultError(response.status, undefined);
    }
    const result: unknown = await response.json().catch((problem: unknown) => {
      if (controller.signal.aborted) throw problem;
      if (response.ok) throw new RequestError(reading ? "Respons server tidak dapat dibaca. Coba lagi." : unknownResult, reading ? response.status : 0);
      return undefined;
    });
    if (controller.signal.aborted) throw cancelled();
    if (context !== null && context !== workspaceToken) throw new SessionExpired("Sesi berubah.");
    if (!response.ok) throw resultError(response.status, result);
    if (result === null) throw new RequestError(reading ? "Respons server tidak dapat dibaca. Coba lagi." : unknownResult, reading ? response.status : 0);
    return result as T;
  } catch (problem) {
    if (signal?.aborted) throw cancelled();
    if (problem instanceof SessionExpired || problem instanceof RequestError) throw problem;
    const retry = reading
      ? "Permintaan terlalu lama. Periksa koneksi, lalu coba lagi."
      : "Koneksi terputus atau respons terlalu lama. Hasil penyimpanan belum diketahui. Periksa daftar sebelum mencoba lagi.";
    throw new RequestError(controller.signal.aborted || !reading ? retry : unavailable, 0);
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export type Section = "ringkasan" | "bengkel" | "showroom" | "stok" | "penerimaan" | "pengeluaran" | "pelanggan" | "supplier" | "katalog" | "akun-staf";
export const sections: Record<Section, { label: string; icon: string; hint: string; allowed: (account: Account) => boolean }> = {
  ringkasan: { label: "Ringkasan", icon: "grid", hint: "Kas tercatat, aktivitas servis, stok, dan barang masuk.", allowed: (account) => account.role === "owner" },
  bengkel: { label: "Bengkel", icon: "wrench", hint: "Penerimaan motor, estimasi servis, dan serah terima.", allowed: (account) => account.canWork },
  showroom: { label: "Showroom", icon: "motor", hint: "Katalog motor dan harga jual Garasi Hobby.", allowed: (account) => account.role === "owner" },
  stok: { label: "Stok", icon: "box", hint: "Saldo suku cadang yang tersedia untuk servis.", allowed: (account) => account.canWork || account.canReceive },
  penerimaan: { label: "Barang masuk", icon: "receive", hint: "Simpan draf dan finalisasi penerimaan untuk menambah stok.", allowed: (account) => account.canReceive },
  pengeluaran: { label: "Pengeluaran", icon: "wallet", hint: "Catatan pembayaran dan koreksi kas keluar.", allowed: (account) => account.role === "owner" },
  pelanggan: { label: "Pelanggan", icon: "users", hint: "Kelola pelanggan dan motor yang masuk bengkel.", allowed: (account) => account.canWork },
  supplier: { label: "Pemasok", icon: "truck", hint: "Pemasok untuk penerimaan suku cadang.", allowed: (account) => account.canReceive },
  katalog: { label: "Katalog", icon: "edit", hint: "Barang dan jasa untuk estimasi dan penerimaan.", allowed: (account) => account.role === "owner" },
  "akun-staf": { label: "Akun Staf", icon: "shield", hint: "Atur akses masuk untuk staf bengkel dan gudang.", allowed: (account) => account.role === "owner" || account.role === "admin" },
};

export function Operations({ session, account, section, onExpired, workId, theme, expenseEditor, closeExpenseEditor }: {
  session: Session; account: Account; section: Exclude<Section, "akun-staf" | "showroom">; onExpired: () => void; workId?: string; theme: Theme;
  expenseEditor: boolean; closeExpenseEditor: () => void;
}) {
  if (section === "ringkasan") return <SummaryPage onExpired={onExpired} theme={theme} />;
  if (section === "pengeluaran") return <Expenses csrf={session.csrf} accountId={account.id} onExpired={onExpired}
    openEditor={expenseEditor} closeEditorRoute={closeExpenseEditor} />;
  if (section === "bengkel") return <WorkOrders csrf={session.csrf} account={account} onExpired={onExpired} workId={workId} />;
  if (section === "penerimaan") return <Receipts csrf={session.csrf} account={account} onExpired={onExpired} />;
  return <MasterData key={section} section={section} csrf={session.csrf} account={account} onExpired={onExpired} />;
}

function SummaryPage({ onExpired, theme }: { onExpired: () => void; theme: Theme }) {
  const [summary, setSummary] = useState<{ data: Summary; fetchedAt: number }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request<Summary>("summary", "GET", "", undefined, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      if (!readFinancialDays(data.financial_days) || !data.work_by_status || !Number.isSafeInteger(data.part_types) ||
          !Number.isSafeInteger(data.out_of_stock) || !Number.isSafeInteger(data.receipt_drafts)) {
        throw new Error("Data ringkasan belum lengkap. Muat ulang aplikasi setelah API diperbarui.");
      }
      setSummary({ data, fetchedAt: Date.now() });
    }).catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setError(problem.message);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [attempt, onExpired]);
  return <WorkshopSummary data={summary?.data} fetchedAt={summary?.fetchedAt} busy={busy} error={error} theme={theme} reload={() => {
    setError("");
    setBusy(true);
    setAttempt((value) => value + 1);
  }} />;
}
