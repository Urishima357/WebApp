import { useEffect, useState } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, FormModal, Page, Panel } from "../components/ui.tsx";
import { request, SessionExpired } from "./Operations.tsx";

const roles = { bengkel: "Staf bengkel", gudang: "Staf gudang" };
type Staff = { id: number; name: string; email: string; role: keyof typeof roles; is_active: boolean };
const endpoint = "staff-accounts";

export function StaffAccounts({ csrf, onExpired }: { csrf: string; onExpired: () => void }) {
  const [accounts, setAccounts] = useState<Staff[]>();
  const [editor, setEditor] = useState<Staff | "new">();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void request<Staff[]>(endpoint, "GET", "", undefined, controller.signal).then((rows) => {
      if (!controller.signal.aborted) setAccounts(rows);
    }).catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setError(problem.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt, onExpired]);

  const save = async (form: FormData) => {
    if (!editor) return;
    const creating = editor === "new";
    const role = form.get("role");
    const password = form.get("password");
    const active = form.get("status") === "active";
    const data = creating ? { name: form.get("name"), email: form.get("email"), role, password } : {
      ...(role !== editor.role && { role }),
      ...(active !== editor.is_active && { is_active: active }),
      ...(password !== "" && { password }),
    };
    if (!Object.keys(data).length) {
      setNote("Tidak ada perubahan pada akun.");
      return;
    }
    try {
      const saved = await request<Staff>(creating ? endpoint : `${endpoint}/${editor.id}`, creating ? "POST" : "PATCH", csrf, data);
      setAccounts((rows) => [...(rows ?? []).filter((row) => row.id !== saved.id), saved]
        .sort((a, b) => a.name.localeCompare(b.name, "id") || a.id - b.id));
      setNote(creating ? "Akun staf dibuat." : "Perubahan akun staf disimpan.");
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else throw problem;
    }
  };
  const open = (account: Staff | "new") => {
    setNote("");
    setEditor(account);
  };

  return <Page title="Akun Staf" icon="shield" subtitle="Atur akses masuk untuk staf bengkel dan gudang."
    action={<Button type="button" icon="plus" disabled={loading || !!error} onClick={() => open("new")}>
      Tambah akun
    </Button>}>
    {note && <p className="notice success" role="status">{note}</p>}
    <Panel title="Daftar akun staf" className="staff-accounts">
      <ErrorMessage error={error} />
      {error ? <Button type="button" variant="secondary" onClick={() => {
        setError("");
        setLoading(true);
        setAttempt((previous) => previous + 1);
      }}>Muat ulang daftar</Button> : loading ? <p role="status">Memuat akun staf…</p> : accounts?.length ?
        <ul className="staff-list">
          {accounts.map((account) => <li className="ops-row" key={account.id}>
            <div className="staff-identity"><strong>{account.name}</strong><small>{account.email}</small>
              <span>{roles[account.role]}</span>
            </div>
            <Badge>{account.is_active ? "Aktif" : "Nonaktif"}</Badge>
            <Button type="button" variant="secondary" aria-label={`Kelola ${account.name} (${account.email})`}
              onClick={() => open(account)}>Kelola</Button>
          </li>)}
        </ul> : <Empty title="Belum ada akun staf" description="Buat akun dengan peran bengkel atau gudang agar staf bisa masuk sendiri." />}
    </Panel>
    {editor && <FormModal title={editor === "new" ? "Tambah akun staf" : "Kelola akun staf"}
      onClose={() => setEditor(undefined)} onSubmit={save} submit={editor === "new" ? "Buat akun" : "Simpan perubahan"}>
      {editor === "new" ? <>
        <Field label="Nama staf" name="name" maxLength={100} required />
        <Field label="Email akun" name="email" type="email" autoComplete="off" maxLength={255} required />
      </> : <div className="staff-identity"><strong>{editor.name}</strong><small>{editor.email}</small></div>}
      <label className="field"><span>Peran</span>
        <select name="role" defaultValue={editor === "new" ? "" : editor.role} required>
          <option value="" disabled>Pilih peran</option>
          {Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {editor !== "new" && <label className="field"><span>Status akses</span>
        <select name="status" defaultValue={editor.is_active ? "active" : "inactive"}>
          <option value="active">Aktif</option><option value="inactive">Nonaktif</option>
        </select>
        <small>Perubahan akses mengakhiri sesi lama. Histori transaksi tetap tersimpan.</small>
      </label>}
      <Field label={editor === "new" ? "Kata sandi awal" : "Kata sandi baru"} name="password" type="password"
        autoComplete="new-password" minLength={12} maxLength={72} required={editor === "new"}
        hint={editor === "new" ? "Pakai minimal 12 karakter (maksimal 72 byte)." : "Kosongkan jika tidak ingin mereset kata sandi. Minimal 12 karakter (maksimal 72 byte)."} />
    </FormModal>}
  </Page>;
}
