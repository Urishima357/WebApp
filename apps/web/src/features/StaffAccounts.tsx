import { useEffect, useRef, useState } from "react";
import { Badge, Button, Empty, ErrorMessage, Field, FormModal, Page, Panel } from "../components/ui.tsx";
import { request, SessionExpired } from "./Operations.tsx";

const staffRoles = { bengkel: "Staf bengkel", gudang: "Staf gudang" };
const roles = { ...staffRoles, admin: "Admin Staf" };
type Staff = { id: number; name: string; username: string; role: keyof typeof roles; is_active: boolean; revision: number };
const endpoint = "staff-accounts";

export function StaffAccounts({ owner, csrf, onExpired }: { owner: boolean; csrf: string; onExpired: () => void }) {
  const [accounts, setAccounts] = useState<Staff[]>();
  const [editor, setEditor] = useState<Staff | "new">();
  const [confirm, setConfirm] = useState<Staff>();
  const [archived, setArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const notice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request<Staff[]>(archived ? `${endpoint}?archived=1` : endpoint, "GET", "", undefined, controller.signal).then((rows) => {
      if (!controller.signal.aborted) setAccounts(rows);
    }).catch((problem: Error) => {
      if (controller.signal.aborted) return;
      if (problem instanceof SessionExpired) onExpired();
      else setError(problem.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [archived, attempt, onExpired]);

  function reload(showArchive: boolean) {
    setNote("");
    setError("");
    setLoading(true);
    setAccounts(undefined);
    setArchived(showArchive);
    setAttempt((n) => n + 1);
  }

  const save = async (form: FormData) => {
    if (!editor) return;
    const creating = editor === "new";
    const role = form.get("role");
    const password = form.get("password");
    const active = form.get("status") === "active";
    const data = creating ? { name: form.get("name"), username: form.get("username"), role, password } : {
      ...(role !== editor.role && { role }),
      ...(active !== editor.is_active && { is_active: active }),
      ...(password !== "" && { password }),
    };
    if (!Object.keys(data).length) {
      setNote("Tidak ada perubahan pada akun.");
      return;
    }
    try {
      const saved = await request<Staff>(creating ? endpoint : `${endpoint}/${editor.id}`, creating ? "POST" : "PATCH", csrf,
        creating ? data : { ...data, revision: editor.revision });
      setAccounts((rows) => [...(rows ?? []).filter((row) => row.id !== saved.id), saved]
        .sort((a, b) => a.name.localeCompare(b.name, "id") || a.id - b.id));
      setNote(creating ? `Akun staf dibuat. Username untuk masuk: ${saved.username}.` : "Perubahan akun staf disimpan.");
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else throw problem;
    }
  };

  async function changeArchive() {
    if (!confirm) return;
    try {
      const path = `${endpoint}/${confirm.id}`;
      await request(archived ? `${path}/restore` : path, archived ? "POST" : "DELETE", csrf, { revision: confirm.revision });
      setAccounts((rows) => rows?.filter((row) => row.id !== confirm.id));
      setNote(archived ? `${confirm.username} dipulihkan dalam keadaan nonaktif. Buka daftar akun lalu pilih Kelola untuk mengaktifkannya.`
        : `Akun ${confirm.username} dihapus. Akses masuk dan sesi lama telah dicabut.`);
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else throw problem;
    }
  }

  return <Page title="Akun Staf" icon="shield" subtitle={owner ? "Kelola Admin Staf dan akses tim bengkel serta gudang."
    : "Anda dapat menambah dan menghapus akun bengkel dan gudang. Perubahan peran dan sandi hanya oleh Owner."}
    action={!archived && <Button type="button" icon="plus" disabled={loading || !!error} onClick={() => { setNote(""); setEditor("new"); }}>
      Tambah akun
    </Button>}>
    {note && <p className="notice success" role="status" tabIndex={-1} ref={notice}>{note}</p>}
    <Panel title={archived ? "Akun yang dihapus" : "Daftar akun staf"} className="staff-accounts">
      <div className="ops-toolbar">
        {owner && <Button variant="secondary" onClick={() => reload(!archived)}>
          {archived ? "Kembali ke daftar akun" : "Lihat akun yang dihapus"}
        </Button>}
        <Button variant="ghost" icon="refresh" disabled={loading} onClick={() => reload(archived)}>Muat ulang daftar</Button>
      </div>
      <ErrorMessage error={error} />
      {loading ? <p role="status">Memuat akun staf…</p> : !error && (accounts?.length ?
        <ul className="staff-list">
          {accounts.map((account) => <li className="ops-row" key={account.id}>
            <div className="staff-identity"><strong>{account.name}</strong><small>{account.username}</small>
              <span>{roles[account.role]}</span>
            </div>
            <Badge>{archived ? "Dihapus" : account.is_active ? "Aktif" : "Nonaktif"}</Badge>
            <div className="staff-actions">
              {owner && !archived && <Button variant="secondary" aria-label={`Kelola ${account.name} (${account.username})`}
                onClick={() => { setNote(""); setEditor(account); }}>Kelola</Button>}
              <Button variant={archived ? "secondary" : "danger"} aria-label={`${archived ? "Pulihkan" : "Hapus"} akun ${account.name} (${account.username})`}
                onClick={() => { setNote(""); setConfirm(account); }}>{archived ? "Pulihkan" : "Hapus"}</Button>
            </div>
          </li>)}
        </ul> : archived ? <Empty title="Tidak ada akun yang dihapus" description="Akun yang dihapus akan muncul di sini." />
          : <Empty title="Belum ada akun staf" description="Pilih Tambah akun untuk memberi akses kepada anggota tim." />)}
    </Panel>
    {confirm && <FormModal title={archived ? "Pulihkan akun staf?" : "Hapus akun staf?"} danger={!archived}
      onClose={() => { setConfirm(undefined); notice.current?.focus(); }} onSubmit={changeArchive}
      submit={archived ? "Pulihkan akun" : "Hapus akun"}>
      <div className="staff-identity"><strong>{confirm.name}</strong><small>{confirm.username} · {roles[confirm.role]}</small></div>
      <p>{archived ? "Akun kembali ke daftar dalam keadaan nonaktif. Sesi sebelumnya tetap berakhir."
        : "Akses masuk akan dicabut dan semua sesi akun ini berakhir. Riwayat transaksi tetap tersimpan. Hanya Owner yang dapat memulihkan akun."}</p>
    </FormModal>}
    {editor && <FormModal title={editor === "new" ? "Tambah akun staf" : "Kelola akun staf"}
      onClose={() => setEditor(undefined)} onSubmit={save} submit={editor === "new" ? "Buat akun" : "Simpan perubahan"}>
      {editor === "new" ? <>
        <Field label="Nama staf" name="name" maxLength={100} required />
        <Field label="Username" name="username" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off"
          spellCheck={false} minLength={3} maxLength={32} required
          hint="3–32 karakter. Awali dengan huruf atau angka. Boleh memakai titik, garis bawah, dan tanda hubung. Huruf besar dan kecil dianggap sama." />
      </> : <div className="staff-identity"><strong>{editor.name}</strong><small>{editor.username}</small></div>}
      <label className="field"><span>Peran</span>
        <select name="role" defaultValue={editor === "new" ? "" : editor.role} required>
          <option value="" disabled>Pilih peran</option>
          {Object.entries(owner ? roles : staffRoles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {owner && <small>Admin Staf hanya dapat melihat, menambah, dan menghapus akun bengkel serta gudang.</small>}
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
