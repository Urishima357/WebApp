import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { Button, ErrorMessage, Icon, LinkButton } from "../components/ui.tsx";
import type { SalesDay } from "./SalesTrend.tsx";
import "../styles/summary.css";

export type Summary = {
  work_by_status: Record<string, number>;
  part_types: number;
  out_of_stock: number;
  receipt_drafts: number;
  sales_days: SalesDay[];
};

const stages = ["Inspeksi", "Menunggu Persetujuan", "Menunggu Barang", "Dikerjakan", "Siap Diambil"];
const number = new Intl.NumberFormat("id-ID");
const updateTime = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

export function WorkshopSummary({ data, fetchedAt, busy, error, reload }: {
  data?: Summary; fetchedAt?: number; busy: boolean; error: string; reload: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = "Ringkasan | Garasi Hobby";
    heading.current?.focus({ preventScroll: true });
  }, []);
  const count = (status: string) => data?.work_by_status[status] ?? 0;
  const active = stages.reduce((sum, status) => sum + count(status), 0);

  return <div className="workshop-summary">
    <header className="board-header">
      <div className="board-heading"><h1 tabIndex={-1} ref={heading}>Ringkasan</h1><p>Status servis, stok suku cadang, dan draf penerimaan.</p></div>
      <div className="board-refresh">
        {fetchedAt !== undefined && <span className="board-freshness">Terakhir dimuat <time dateTime={new Date(fetchedAt).toISOString()}>{updateTime.format(fetchedAt)} WIB</time></span>}
        <Button type="button" icon="refresh" variant="secondary" disabled={busy} onClick={reload}>{busy ? "Memuat…" : "Muat ulang"}</Button>
      </div>
    </header>
    <div className="board-message">
      <ErrorMessage error={error} />
      <p className="sr-only" role="status">{busy ? "Memuat data ringkasan…" : ""}</p>
    </div>
    <div className="board-grid">
      <section className="board-active board-tile" aria-labelledby="board-active-title">
        <h2 id="board-active-title"><Icon name="wrench" size={21} /> WO aktif</h2>
        {data ? <>
          <p className="board-count"><strong className="board-active-number">{number.format(active)}</strong> WO</p>
          <p className="board-detail">Perintah kerja yang belum selesai atau dibatalkan.</p>
        </> : <p className="board-state">{busy ? "Memuat WO…" : "Data WO belum tersedia."}</p>}
        <LinkButton to="/bengkel" secondary>Buka Bengkel</LinkButton>
      </section>
      <section className="board-stock board-tile" aria-labelledby="board-stock-title">
        <h2 id="board-stock-title"><Icon name="box" size={20} /> Stok suku cadang</h2>
        {data && data.part_types > 0 ? <div className="board-stock-reading">
          <p className="board-count"><strong>{number.format(data.out_of_stock)}</strong> dari {number.format(data.part_types)} jenis bersaldo nol</p>
          <p className="board-detail">{number.format(data.part_types - data.out_of_stock)} jenis tersedia</p>
          <meter min={0} max={data.part_types} value={data.out_of_stock} aria-label="Jenis suku cadang bersaldo nol" />
        </div> : <p className="board-state">{data ? "Belum ada suku cadang di katalog." : busy ? "Memuat stok…" : "Saldo belum tersedia."}</p>}
        <LinkButton to="/stok" secondary>Lihat Stok</LinkButton>
      </section>
      <section className="board-receipts board-tile" aria-labelledby="board-receipts-title">
        <h2 id="board-receipts-title"><Icon name="receive" size={20} /> Barang masuk</h2>
        {data ? <>
          <p className="board-count"><strong>{number.format(data.receipt_drafts)}</strong> draf</p>
          <p className="board-detail">Menunggu finalisasi.</p>
        </> : <p className="board-state">{busy ? "Memuat draf…" : "Draf belum tersedia."}</p>}
        <LinkButton to="/penerimaan" secondary>Lihat Barang Masuk</LinkButton>
      </section>
      <section className="board-status board-ledger" aria-labelledby="board-status-title">
        <h2 id="board-status-title">Status servis</h2>
        {data && Object.keys(data.work_by_status).length ? <>
          <p className="board-detail">Jumlah WO di setiap tahap.</p>
          <dl>{stages.map((status) => {
            const value = count(status);
            return <div key={status} style={{ "--stage-share": active ? value / active : 0 } as CSSProperties}>
              <dt>{status}</dt><dd>{number.format(value)}</dd>
            </div>;
          })}</dl>
          <p className="board-closed"><span>{number.format(count("Selesai"))} selesai</span><span>{number.format(count("Dibatalkan"))} dibatalkan</span></p>
        </> : <p className="board-state">{data ? "Belum ada pekerjaan servis." : busy ? "Memuat status…" : "Status belum tersedia."}</p>}
      </section>
      <section className="board-queue board-ledger" aria-labelledby="board-queue-title">
        <h2 id="board-queue-title">Tindak lanjut servis</h2>
        {active > 0 ? <>
          <p className="board-detail">Dari {number.format(active)} WO yang masih aktif.</p>
          <dl>
            <div className="board-queue-card">
              <dt><span className="board-queue-icon"><Icon name="clock" size={20} /></span>Menunggu persetujuan</dt>
              <dd><strong>{number.format(count("Menunggu Persetujuan"))}</strong> WO</dd>
            </div>
            <div className="board-queue-card">
              <dt><span className="board-queue-icon"><Icon name="check" size={20} /></span>Siap diambil</dt>
              <dd><strong>{number.format(count("Siap Diambil"))}</strong> WO</dd>
            </div>
          </dl>
        </> : <p className="board-state">{data ? "Belum ada WO aktif untuk ditindaklanjuti." : busy ? "Memuat tindak lanjut…" : "Tindak lanjut belum tersedia."}</p>}
      </section>
    </div>
  </div>;
}
