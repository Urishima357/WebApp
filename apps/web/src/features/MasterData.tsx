import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Badge, Button, Empty, Field, Icon, LinkButton, Page, Panel, Select, useDraftGuard } from "../components/ui.tsx";
import { money } from "../lib/domain.ts";
import { request, RequestError, sections, SessionExpired } from "./Operations.tsx";
import type { Account } from "./Operations.tsx";
import { CatalogPicker, FormFeedback, formText, PickRecordButton, RecordLabel, RecordResults, RecordSearch, useRecordPage } from "./OperationsRecords.tsx";
import type { Choice, Customer, Entry, Item } from "./OperationsRecords.tsx";

type Section = "pelanggan" | "supplier" | "katalog" | "stok";
type Props = { section: Section; csrf: string; account: Account; onExpired: () => void };
type FormIssues = (field: string) => string | undefined;
type Duplicate = { field: "phone" | "plate"; next: string };
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 4 });

export function MasterData(props: Props) {
  if (props.section === "pelanggan") return <Customers csrf={props.csrf} onExpired={props.onExpired} />;
  if (props.section === "supplier") return <Suppliers csrf={props.csrf} account={props.account} onExpired={props.onExpired} />;
  return <Catalog section={props.section} csrf={props.csrf} account={props.account} onExpired={props.onExpired} />;
}

function RefreshButton({ reload }: { reload: () => void }) {
  return <Button type="button" icon="refresh" variant="secondary" onClick={reload}>Muat ulang</Button>;
}

function CreateForm({ title, label, csrf, onExpired, endpoint, payload, children, overlay, onDirty, onCreated, duplicate }: {
  title: string; label: string; csrf: string; onExpired: () => void; endpoint: string;
  payload: (data: FormData) => Record<string, unknown>;
  children: (issue: FormIssues) => ReactNode;
  overlay?: (changed: (field: string) => void) => ReactNode;
  onDirty: (dirty: boolean) => void;
  onCreated: (id: number, input: Record<string, unknown>) => void;
  duplicate?: Duplicate;
}) {
  const titleId = useId();
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState<RequestError>();
  const [message, setMessage] = useState("");
  const [focusError, setFocusError] = useState(false);
  useDraftGuard(busy);

  useEffect(() => {
    if (busy || !focusError) return;
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field && Object.keys(invalid?.errors ?? {}).length === 1) field.focus();
    else summary.current?.focus();
    setFocusError(false);
  }, [busy, focusError]);

  const changed = (field: string) => {
    onDirty(true);
    setInvalid((previous) => {
      if (!previous?.errors[field]) return previous;
      const errors = { ...previous.errors };
      delete errors[field];
      return Object.keys(errors).length ? new RequestError(previous.message, previous.status, errors) : undefined;
    });
  };
  async function save(data: FormData) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    setInvalid(undefined);
    try {
      const input = payload(data);
      const send = (confirmed: boolean) => request<{ id: number }>(endpoint, "POST", csrf,
        confirmed ? { ...input, confirm_duplicate: true } : input);
      const result = await send(false).catch((problem: unknown) => {
        if (!(problem instanceof RequestError) || problem.status !== 409 || !duplicate || !input[duplicate.field] || !problem.errors[duplicate.field]?.length) throw problem;
        if (!window.confirm(`${problem.errors[duplicate.field][0]}\n\nTetap tambahkan data baru?`)) {
          throw new RequestError(duplicate.next, 409, { [duplicate.field]: [duplicate.next] });
        }
        return send(true);
      });
      if (!Number.isSafeInteger(result?.id) || result.id < 1) {
        throw new RequestError("Respons penyimpanan tidak lengkap. Periksa daftar sebelum mencoba lagi.", 200);
      }
      form.current?.reset();
      onDirty(false);
      onCreated(result.id, input);
      setMessage("Data tersimpan.");
    } catch (problem) {
      if (problem instanceof SessionExpired) onExpired();
      else {
        setInvalid(problem instanceof RequestError ? problem : new RequestError("Data belum dapat disimpan. Coba lagi.", 0));
        setFocusError(true);
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <>
    <form ref={form} className="panel ops-form ops-record-form" aria-labelledby={titleId}
      aria-busy={busy} onChange={(event) => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) changed(event.target.name);
      }}
      onSubmit={(event) => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}>
      <h2 id={titleId}>{title}</h2>
      {invalid && <FormFeedback form={form} summary={summary} errors={invalid.errors}
        message={invalid.status === 422 && Object.keys(invalid.errors).length > 0 ? "Periksa kembali isian yang ditandai." : invalid.message} />}
      {message && <p className="notice success" role="status">{message}</p>}
      <fieldset disabled={busy}>
        {children((field) => invalid?.errors[field]?.[0])}
        <Button type="submit">{busy ? "Menyimpan…" : label}</Button>
      </fieldset>
    </form>
    {overlay?.(changed)}
  </>;
}

function Customers({ csrf, onExpired }: Pick<Props, "csrf" | "onExpired">) {
  const listing = useRecordPage<Customer>("catalog", onExpired, { group: "customers" });
  const [personDirty, setPersonDirty] = useState(false);
  const [vehicleDirty, setVehicleDirty] = useState(false);
  const [customer, setCustomer] = useState<Choice>();
  const [choose, setChoose] = useState(false);
  useDraftGuard(personDirty || vehicleDirty);

  return <Page title={sections.pelanggan.label} icon={sections.pelanggan.icon} subtitle={sections.pelanggan.hint}
    action={<RefreshButton reload={listing.reload} />}>
    <div className="ops-grid">
      <Panel title="Pelanggan dan motor" className="ops-record-panel">
        <RecordSearch label="Cari nama, telepon, atau motor" listing={listing} />
        <RecordResults listing={listing} label="pelanggan" empty={<Empty title="Belum ada pelanggan" description="Tambahkan pelanggan sebelum mendaftarkan motor untuk servis." />}>
          {(rows) => <ul className="ops-list">{rows.map((person) => <li key={person.id} className="ops-row ops-customer-row">
            <RecordLabel icon="users" name={person.name} detail={person.phone_hint || (!person.vehicles.length ? "Belum ada motor" : undefined)} />
            {person.vehicles.length > 0 ? <ul className="ops-vehicles">{person.vehicles.map((vehicle) => <li key={vehicle.id}>
              <Icon name="motor" size={16} /><span>{vehicle.model}</span>{vehicle.plate && <span className="ops-plate">{vehicle.plate}</span>}
            </li>)}</ul> : person.phone_hint && <small className="ops-muted">Belum ada motor</small>}
          </li>)}</ul>}
        </RecordResults>
      </Panel>
      <div className="ops-record-stack">
        <CreateForm title="Pelanggan baru" label="Tambah pelanggan" endpoint="customers" csrf={csrf} onExpired={onExpired}
          onDirty={setPersonDirty} onCreated={(id, input) => { setCustomer((previous) => previous ?? { id, name: String(input.name) }); listing.reload(); }}
          duplicate={{ field: "phone", next: "Cari pelanggan lama melalui nama atau nomor telepon sebelum menambahkan data baru." }}
          payload={(data) => ({ name: formText(data, "name"), phone: formText(data, "phone") })}>
          {(issue) => <>
            <Field name="name" label="Nama pelanggan" maxLength={120} required error={issue("name")} />
            <Field name="phone" label="Telepon" type="tel" autoComplete="off" maxLength={32} error={issue("phone")} />
          </>}
        </CreateForm>
        <CreateForm title="Motor pelanggan" label="Tambah motor" endpoint="vehicles" csrf={csrf} onExpired={onExpired}
          onDirty={setVehicleDirty} onCreated={() => { setCustomer(undefined); listing.reload(); }}
          overlay={(changed) => choose && <CatalogPicker group="customers" selected={customer?.id} onExpired={onExpired}
            onClose={() => setChoose(false)} onPick={(value) => { setCustomer(value); changed("customer_id"); }} />}
          duplicate={{ field: "plate", next: "Cari motor yang sudah terdaftar melalui nomor polisi sebelum menambahkan data baru." }}
          payload={(data) => {
            if (!customer) throw new RequestError("Pilih pelanggan terlebih dahulu.", 422, { customer_id: ["Pilih pelanggan pemilik motor."] });
            return { customer_id: customer.id, model: formText(data, "model"), plate: formText(data, "plate"),
              frame: formText(data, "frame"), engine: formText(data, "engine") };
          }}>
          {(issue) => <>
            <PickRecordButton name="customer_id" label="Pelanggan" placeholder="Cari pelanggan" selected={customer} choose={() => setChoose(true)}
              issue={issue("customer_id")} />
            <Field name="model" label="Model motor" maxLength={120} required error={issue("model")} />
            <Field name="plate" label="Nomor polisi" maxLength={20} autoCapitalize="characters" error={issue("plate")} />
            <Field name="frame" label="Nomor rangka" maxLength={40} autoCapitalize="characters" error={issue("frame")} />
            <Field name="engine" label="Nomor mesin" maxLength={40} autoCapitalize="characters" error={issue("engine")} />
          </>}
        </CreateForm>
      </div>
    </div>
  </Page>;
}

function Suppliers({ csrf, account, onExpired }: Pick<Props, "csrf" | "account" | "onExpired">) {
  const listing = useRecordPage<Entry>("catalog", onExpired, { group: "suppliers" });
  const [dirty, setDirty] = useState(false);
  useDraftGuard(dirty);
  return <Page title={sections.supplier.label} icon={sections.supplier.icon} subtitle={sections.supplier.hint}
    action={<RefreshButton reload={listing.reload} />}>
    <div className={account.role === "owner" ? "ops-grid" : undefined}>
      <Panel title="Daftar pemasok" className="ops-record-panel">
        <RecordSearch label="Cari nama pemasok" listing={listing} />
        <RecordResults listing={listing} label="pemasok" empty={<Empty title="Belum ada pemasok" description="Pemasok diperlukan untuk membuat draf penerimaan." />}>
          {(rows) => <ul className="ops-list">{rows.map((entry) => <li className="ops-row" key={entry.id}>
            <RecordLabel icon="truck" name={entry.name} />
          </li>)}</ul>}
        </RecordResults>
      </Panel>
      {account.role === "owner" && <CreateForm title="Pemasok baru" label="Tambah pemasok" endpoint="suppliers" csrf={csrf} onExpired={onExpired}
        onDirty={setDirty} onCreated={listing.reload} payload={(data) => ({ name: formText(data, "name") })}>
        {(issue) => <Field name="name" label="Nama pemasok" maxLength={120} required error={issue("name")} />}
      </CreateForm>}
    </div>
  </Page>;
}

function Catalog({ section, account, csrf, onExpired }: Omit<Props, "section"> & { section: "katalog" | "stok" }) {
  const stocks = section === "stok";
  const listing = useRecordPage<Item>("catalog", onExpired, { group: stocks ? "parts" : "catalog" });
  const [dirty, setDirty] = useState(false);
  useDraftGuard(dirty);

  const list = <Panel title={stocks ? "Saldo suku cadang" : "Barang dan jasa"} className="ops-record-panel">
    <RecordSearch label={stocks ? "Cari kode atau nama suku cadang" : "Cari kode atau nama barang dan jasa"} listing={listing} />
    <RecordResults listing={listing} label={stocks ? "stok" : "katalog"} empty={stocks
      ? <Empty title="Belum ada suku cadang" description="Suku cadang muncul setelah ditambahkan ke katalog."
          action={account.role === "owner" && <LinkButton to="/katalog" secondary>Buka katalog</LinkButton>} />
      : <Empty title="Katalog masih kosong" description="Tambahkan barang atau jasa untuk dipakai saat membuat estimasi." />}>
      {(rows) => <ul className="ops-list">{rows.map((item) => <li className="ops-row" key={item.id}>
        <RecordLabel icon={item.kind === "part" ? "box" : "wrench"} name={item.name} detail={item.code} />
        {stocks ? <>
          <div className="ops-stock-balance">
            <strong>{item.balance} <span>{item.unit}</span></strong>
            {item.average_cost != null && <small>Modal rata-rata {currency.format(Number(item.average_cost))}</small>}
          </div>
          <Badge>{Number(item.balance) === 0 ? "Habis" : "Tersedia"}</Badge>
        </> : <>
          <span className="ops-category">{item.kind === "part" ? "Suku cadang" : "Jasa"}</span>
          {item.price != null && <strong className="money">{money(item.price)}</strong>}
        </>}
      </li>)}</ul>}
    </RecordResults>
  </Panel>;
  return <Page title={sections[section].label} icon={sections[section].icon} subtitle={sections[section].hint}
    action={<RefreshButton reload={listing.reload} />}>
    {stocks ? list : <div className="ops-grid">
      {list}
      <CreateForm title="Barang atau jasa baru" label="Tambah ke katalog" endpoint="items" csrf={csrf} onExpired={onExpired}
        onDirty={setDirty} onCreated={listing.reload} payload={(data) => ({ code: formText(data, "code"), name: formText(data, "name"),
          kind: formText(data, "kind"), unit: formText(data, "unit"), price: Number(data.get("price")) })}>
        {(issue) => <>
          <Select name="kind" label="Jenis" error={issue("kind")} required>
            <option value="">Pilih jenis</option><option value="part">Suku cadang</option><option value="service">Jasa</option>
          </Select>
          <Field name="code" label="Kode" maxLength={32} required error={issue("code")} />
          <Field name="name" label="Nama barang atau jasa" maxLength={120} required error={issue("name")} />
          <Field name="unit" label="Satuan" maxLength={24} required error={issue("unit")} />
          <Field name="price" label="Harga jual (Rp)" type="number" min="0" max="100000000" step="1" inputMode="numeric" required error={issue("price")} />
        </>}
      </CreateForm>
    </div>}
  </Page>;
}
