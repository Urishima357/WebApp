import { useState } from "react";
import { useCan, useStore } from "../app/store.tsx";
import {
  Badge,
  Button,
  Empty,
  Field,
  FormModal,
  Icon,
  LinkButton,
  Page,
  Panel,
  Search,
  href,
} from "../components/ui.tsx";
import { uid } from "../lib/domain.ts";
import type { Customer, Vehicle } from "../lib/domain.ts";

export function Customers({ path }: { path: string }) {
  const { state, run, notify } = useStore();
  const [q, setQ] = useState("");
  const [modal, setModal] = useState("");
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [contact, setContact] = useState("");
  const canWorkshop = useCan("workshop");
  const id = path.split("/")[2];
  const selected = state.customers.find((c) => c.id === id);
  const rows = state.customers.filter((c) =>
    `${c.name} ${c.contact} ${state.vehicles
      .filter((v) => v.customerId === c.id)
      .map((v) => `${v.plate} ${v.brand} ${v.model}`)
      .join(" ")}`
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  const ownedVehicles = state.vehicles.filter((v) => !!v.customerId);
  const noContactCount = state.customers.filter((c) => !c.contact).length;
  const duplicate =
    contact &&
    state.customers.find(
      (c) =>
        c.id !== editing?.id &&
        c.contact.replace(/\D/g, "") === contact.replace(/\D/g, ""),
    );
  function openCustomer(c: Customer | null) {
    setEditing(c);
    setContact(c?.contact || "");
    setModal("customer");
  }
  return (
    <Page
      title={selected ? selected.name : "Pelanggan & motor"}
      subtitle={
        selected
          ? selected.contact || "Kontak belum dicatat"
          : "Kenali pemiliknya. Jaga perjalanan motornya."
      }
      back={selected ? "/pelanggan" : undefined}
      action={
        <Button
          icon={selected ? "edit" : "plus"}
          onClick={() => openCustomer(selected || null)}
        >
          {selected ? "Ubah pelanggan" : "Tambah pelanggan"}
        </Button>
      }
    >
      {selected ? (
        <div className="detail-columns customer-detail-grid">
          <Panel
            className="customer-motors-panel"
            title="Motor pelanggan"
            action={
              <Button
                variant="secondary"
                icon="plus"
                onClick={() => {
                  setEditingVehicle(null);
                  setModal("vehicle");
                }}
              >
                Tambah motor
              </Button>
            }
          >
            {state.vehicles
              .filter((v) => v.customerId === selected.id)
              .map((v) => (
                <div className="list-row customer-motor" key={v.id}>
                  <span className="part-icon customer-motor-icon">
                    <Icon name="motor" size={26} />
                  </span>
                  <span className="customer-motor-info">
                    <strong>
                      {v.brand} {v.model}
                    </strong>
                    <small>
                      {v.plate || "Tanpa pelat"} ·{" "}
                      {v.year || "Tahun belum dicatat"}
                    </small>
                    <small>{v.id}</small>
                  </span>
                  <span className="customer-motor-action">
                    <Badge>Milik Pelanggan</Badge>
                    <Button
                      variant="secondary"
                      icon="edit"
                      onClick={() => {
                        setEditingVehicle(v);
                        setModal("vehicle");
                      }}
                    >
                      Ubah motor
                    </Button>
                    {canWorkshop && (
                      <LinkButton secondary to="/bengkel/baru">
                        Buat WO
                      </LinkButton>
                    )}
                  </span>
                </div>
              ))}
            {!state.vehicles.some((v) => v.customerId === selected.id) && (
              <Empty
                title="Belum ada motor"
                description="Tambahkan motor pertama pelanggan ini."
              />
            )}
          </Panel>
          <Panel className="customer-info-panel" title="Data pelanggan">
            <dl className="customer-info-list">
              <dt>Kontak</dt>
              <dd>{selected.contact || "Belum dicatat"}</dd>
              <dt>Alamat</dt>
              <dd>{selected.address || "Belum dicatat"}</dd>
            </dl>
            <p className="field-hint">
              Pelanggan tidak memiliki akun aplikasi. Identitas motor tetap sama
              setelah penjualan dan servis.
            </p>
          </Panel>
        </div>
      ) : (
        <>
          <div className="customer-overview">
            <div className="customer-metric">
              <span>Total pelanggan</span>
              <strong>{state.customers.length}</strong>
              <small>tercatat di bengkel</small>
            </div>
            <div className="customer-metric">
              <span>Motor tercatat</span>
              <strong>{ownedVehicles.length}</strong>
              <small>dimiliki pelanggan</small>
            </div>
            <div className="customer-metric">
              <span>Tanpa kontak</span>
              <strong className="amber-text">{noContactCount}</strong>
              <small>perlu dilengkapi</small>
            </div>
          </div>
          <Panel className="customer-panel">
            <div className="toolbar customer-toolbar">
              <Search
                value={q}
                onChange={setQ}
                placeholder="Cari nama, kontak, pelat, atau motor"
              />
              <span className="customer-count">{rows.length} pelanggan</span>
            </div>
            <div className="table-wrap">
              <table className="customers-table">
                <thead>
                  <tr>
                    <th>Pelanggan</th>
                    <th>Kontak</th>
                    <th>Motor</th>
                    <th scope="col">
                      <span className="sr-only">Tindakan</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td className="customer-name-cell">
                        <a
                          href={href(`/pelanggan/${c.id}`)}
                          className="stack-link"
                        >
                          <strong>{c.name}</strong>
                          <small>{c.address}</small>
                        </a>
                      </td>
                      <td className="customer-contact-cell">
                        {c.contact || "Belum dicatat"}
                      </td>
                      <td className="customer-vehicles-cell">
                        <strong>
                          {
                            state.vehicles.filter((v) => v.customerId === c.id)
                              .length
                          }
                        </strong>{" "}
                        motor
                      </td>
                      <td className="customer-action-cell">
                        <a
                          className="icon-button"
                          href={href(`/pelanggan/${c.id}`)}
                          aria-label={`Buka ${c.name}`}
                        >
                          <Icon name="chevron" size={17} />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-customers">
              {rows.map((c) => (
                <a
                  key={c.id}
                  className="customer-card"
                  href={href(`/pelanggan/${c.id}`)}
                >
                  <div className="customer-card-top">
                    <span className="customer-card-id">
                      <strong>{c.name}</strong>
                      <small>{c.address || "Alamat belum dicatat"}</small>
                    </span>
                    <Icon name="chevron" size={17} />
                  </div>
                  <div className="customer-card-bottom">
                    <span>
                      <small>Kontak</small>
                      <strong>{c.contact || "Belum dicatat"}</strong>
                    </span>
                    <span>
                      <small>Motor</small>
                      <strong>
                        {
                          state.vehicles.filter((v) => v.customerId === c.id)
                            .length
                        }
                      </strong>
                    </span>
                  </div>
                </a>
              ))}
            </div>
            {!rows.length && <Empty />}
          </Panel>
        </>
      )}
      {modal === "customer" && (
        <FormModal
          title={editing ? "Ubah pelanggan" : "Tambah pelanggan"}
          onClose={() => setModal("")}
          onSubmit={(data) => {
            run({
              type: "customer",
              value: {
                id: editing?.id || uid(),
                name: String(data.get("name")).trim(),
                contact,
                address: String(data.get("address")),
              },
            });
            notify("Pelanggan tersimpan.");
          }}
        >
          <Field
            label="Nama pelanggan"
            name="name"
            defaultValue={editing?.name}
            required
            maxLength={120}
          />
          <Field
            label="Kontak (jika tersedia)"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            maxLength={80}
          />
          {duplicate && (
            <div className="notice">
              Kontak sama dengan {duplicate.name}.
              <a
                className="text-link"
                href={href(`/pelanggan/${duplicate.id}`)}
                onClick={() => setModal("")}
              >
                Gunakan pelanggan ini
              </a>
            </div>
          )}
          <Field
            label="Alamat (opsional)"
            name="address"
            defaultValue={editing?.address}
            maxLength={1000}
          />
        </FormModal>
      )}
      {modal === "vehicle" && selected && (
        <FormModal
          title={
            editingVehicle
              ? "Ubah motor pelanggan"
              : "Tambah motor pelanggan"
          }
          onClose={() => {
            setModal("");
            setEditingVehicle(null);
          }}
          onSubmit={(data) => {
            const v: Vehicle = {
              id: `VEH-${uid().slice(0, 8)}`,
              customerId: selected.id,
              showroom: false,
              status: "Terjual",
              price: 0,
              cost: 0,
              notes: "",
              photos: [],
              reservedFor: "",
              reservedAt: "",

              ...(editingVehicle ?? {}),

              brand: String(data.get("brand")).trim(),
              model: String(data.get("model")).trim(),
              plate: String(data.get("plate")).trim().toUpperCase(),
              year: String(data.get("year")),
              color: String(data.get("color")).trim(),
              chassis: String(data.get("chassis")).trim().toUpperCase(),
              engine: String(data.get("engine")).trim().toUpperCase(),
            };

            run({ type: "vehicle", value: v });

            notify(
              editingVehicle
                ? "Data motor berhasil diperbarui."
                : "Motor pelanggan tersimpan."
            );
          }}
        >
          <div className="form-grid customer-vehicle-grid">
            <Field
              label="Merek"
              name="brand"
              required
              maxLength={80}
              defaultValue={editingVehicle?.brand ?? ""}
            />

            <Field
              label="Model / tipe"
              name="model"
              required
              maxLength={100}
              defaultValue={editingVehicle?.model ?? ""}
            />

            <Field
              label="Pelat (opsional)"
              name="plate"
              maxLength={20}
              defaultValue={editingVehicle?.plate ?? ""}
            />

            <Field
              label="Tahun (opsional)"
              name="year"
              type="number"
              min={1900}
              max={new Date().getFullYear() + 1}
              defaultValue={editingVehicle?.year ?? ""}
            />

            <Field
              label="Warna"
              name="color"
              defaultValue={editingVehicle?.color ?? ""}
            />

            <Field
              label="Nomor rangka"
              name="chassis"
              maxLength={60}
              defaultValue={editingVehicle?.chassis ?? ""}
            />

            <Field
              label="Nomor mesin"
              name="engine"
              maxLength={60}
              defaultValue={editingVehicle?.engine ?? ""}
            />
          </div>

          <p className="field-hint">
            {editingVehicle
              ? "Perubahan data tidak membuat identitas motor baru."
              : "Cari motor yang sudah ada sebelum membuat identitas baru. Nomor rangka dan mesin yang terisi harus unik."}
          </p>
        </FormModal>
      )}
    </Page>
  );
}
