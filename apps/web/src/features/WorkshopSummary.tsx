import { Empty, Icon, LinkButton } from "../components/ui.tsx";
import "../styles/summary.css";

export type Summary = {
  work_by_status: Record<string, number>;
  part_types: number;
  out_of_stock: number;
  receipt_drafts: number;
};

const activeStatuses = ["Inspeksi", "Menunggu Persetujuan", "Menunggu Barang", "Dikerjakan", "Siap Diambil"];
const statuses = [...activeStatuses, "Selesai", "Dibatalkan"];

export function WorkshopSummary({ data }: { data: Summary }) {
  const count = (status: string) => data.work_by_status[status] ?? 0;
  const active = activeStatuses.reduce((total, status) => total + count(status), 0);
  const hasWork = Object.keys(data.work_by_status).length > 0;

  return <div className="workshop-summary">
    <section className="panel summary-lead" aria-labelledby="summary-active">
      <div className="summary-lead-copy">
        <h2 id="summary-active"><Icon name="wrench" size={21} /> WO aktif</h2>
        <p className="summary-total">{active}</p>
        <p>Perintah kerja yang belum selesai atau dibatalkan.</p>
        <LinkButton to="/bengkel" secondary>Buka Bengkel</LinkButton>
      </div>
      <div className="summary-roller" aria-hidden="true"><Icon name="motor" size={76} /></div>
    </section>
    <section className="panel summary-status" aria-labelledby="summary-status">
      <h2 id="summary-status"><Icon name="receipt" size={19} /> Status servis</h2>
      {hasWork ? <dl className="summary-status-list">
        {statuses.map((status) => <div key={status}>
          <dt>{status}</dt><dd>{count(status)}</dd>
        </div>)}
      </dl> : <Empty title="Belum ada WO" description="WO baru akan muncul di sini setelah penerimaan motor dicatat." />}
    </section>
    <div className="summary-inventory">
      <section className="panel" aria-labelledby="summary-stock">
        <h2 id="summary-stock"><Icon name="box" size={19} /> Stok suku cadang</h2>
        {data.part_types > 0 ? <p><strong className="summary-count">{data.out_of_stock}</strong> dari {data.part_types} jenis bersaldo nol.</p>
          : <p>Belum ada suku cadang di katalog.</p>}
        <LinkButton to="/stok" secondary>Lihat Stok</LinkButton>
      </section>
      <section className="panel" aria-labelledby="summary-receipts">
        <h2 id="summary-receipts"><Icon name="receive" size={19} /> Barang masuk</h2>
        {data.receipt_drafts > 0 ? <p><strong className="summary-count">{data.receipt_drafts}</strong> draf belum difinalisasi.</p>
          : <p>Tidak ada draf menunggu finalisasi.</p>}
        <LinkButton to="/penerimaan" secondary>Lihat Barang Masuk</LinkButton>
      </section>
    </div>
  </div>;
}
