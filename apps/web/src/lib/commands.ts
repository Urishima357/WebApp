import { useRef } from "react";

/** UUID v4, including WebViews with getRandomValues but no randomUUID. Never use Math.random for IDs. */
export function commandId(): string {
  const rng = globalThis.crypto;
  if (rng?.randomUUID) return rng.randomUUID();
  if (!rng?.getRandomValues) throw new Error("Browser ini perlu diperbarui sebelum menyimpan transaksi.");
  const bytes = rng.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

const marker = "gh.pending.v1:";

// Local change detector only, not an authentication token. The API independently compares
// the entire normalized payload and actor. Never persist form fields, photos or credentials.
function signature(id: string, payload?: object) {
  if (!payload) return "";
  let sum = 2166136261;
  const text = id + JSON.stringify(payload);
  for (let i = 0; i < text.length; i++) sum = Math.imul(sum ^ text.charCodeAt(i), 16777619);
  return (sum >>> 0).toString(16);
}

export function useCommandKey(scope: string) {
  const key = marker + scope;
  const memory = useRef<{ key: string; value: string } | undefined>(undefined);
  function read() {
    if (memory.current?.key === key) return memory.current.value;
    try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; }
  }
  const valid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}:[a-f0-9]{0,8}$/i;
  return {
    pending: () => valid.test(read()),
    matches(payload: object): boolean {
      const previous = read();
      const [saved, checksum] = previous.split(":");
      return valid.test(previous) && checksum === signature(saved, payload);
    },
    current(payload?: object): string {
      const previous = read();
      const [saved, checksum] = previous.split(":");
      if (valid.test(previous) && (!payload || checksum === signature(saved, payload))) {
        memory.current = { key, value: previous };
        return saved;
      }
      const id = commandId();
      const value = `${id}:${signature(id, payload)}`;
      memory.current = { key, value };
      try { sessionStorage.setItem(key, value); } catch { /* Keep the in-memory copy. */ }
      return id;
    },
    clear() {
      const old = read();
      try { if (sessionStorage.getItem(key) === old) sessionStorage.removeItem(key); } catch { /* Memory only. */ }
      if (memory.current?.key === key) memory.current = undefined;
    },
  };
}
