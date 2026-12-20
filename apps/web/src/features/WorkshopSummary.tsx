import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Button, ErrorMessage, Icon, LinkButton, Select } from "../components/ui.tsx";
import { calendarLabel, formatRupiah, integer, periodTotals } from "../lib/finance.ts";
import type { FinancialDay } from "../lib/finance.ts";
import type { Theme } from "../lib/theme.ts";
import { CashbookTrend } from "./CashbookTrend.tsx";
import "../styles/summary.css";

export type Summary = {
  work_by_status: Record<string, number>;
  approval_by_decision?: { pending: number; disetujui: number; ditolak: number };
  part_types: number; out_of_stock: number; receipt_drafts: number;
  financial_days: FinancialDay[];
};
const stages = ["Draft", "Inspeksi", "Menunggu Persetujuan", "Menunggu Barang", "Dikerjakan", "Siap Diambil"];
const updateTime = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const n = integer.format;

export function WorkshopSummary({ data, fetchedAt, busy, error, reload, theme }: {
  data?: Summary; fetchedAt?: number; busy: boolean; error: string; reload: () => void; theme: Theme;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [period, setPeriod] = useState(30);
  useEffect(() => { document.title = "Ringkasan | Garasi Hobby"; heading.current?.focus({ preventScroll: true }); }, []);
  const days = data?.financial_days.slice(-period);
  const totals = days ? periodTotals(days) : undefined;
  const count = (status: string) => data?.work_by_status[status] ?? 0;
  const active = stages.reduce((sum, status) => sum + count(status), 0);
  const decision = data?.approval_by_decision;
  const pending = decision?.pending ?? count("Menunggu Persetujuan");
  const breakdown = stages.flatMap((status) => status === "Menunggu Persetujuan" && decision ? [
    { status, value: pending },
    ...(decision.disetujui ? [{ status: "Disetujui, belum dimulai", value: decision.disetujui }] : []),
    ...(decision.ditolak ? [{ status: "Estimasi ditolak", value: decision.ditolak }] : []),
  ] : [{ status, value: count(status) }]);
  const unavailable = busy ? "Memuat data…" : "Belum dapat dimuat";

  return <div className="workshop-summary">
    <header className="board-header">
      <div className="board-heading"><h1 tabIndex={-1} ref={heading}>Ringkasan</h1><p>Keuangan dan kegiatan bengkel.</p></div>
      <div className="board-refresh">
        {fetchedAt !== undefined && <span className="board-freshness">Terakhir dimuat <time dateTime={new Date(fetchedAt).toISOString()}>{updateTime.format(fetchedAt)} WIB</time></span>}
        <Button type="button" icon="refresh" variant="secondary" disabled={busy} onClick={reload}>{busy ? "Memuat…" : "Muat ulang"}</Button>
      </div>
    </header>
    <div className="board-message"><ErrorMessage error={error} />
      <p className="sr-only" role="status">{busy ? "Memuat data ringkasan…" : data && !error ? "Ringkasan dimuat." : ""}</p>
      {error && data && <p className="notice">Data terakhir ditampilkan. Muat ulang untuk melihat angka terbaru.</p>}
    </div>
    <section className="finance-overview" aria-labelledby="finance-title" aria-busy={busy}>
      <div className="finance-heading"><div><h2 id="finance-title">Arus kas tercatat</h2>
        <p>{days ? `${calendarLabel(days[0].date)} – ${calendarLabel(days[days.length - 1].date)} (WIB)` : "Pilih periode pencatatan (WIB)."}</p></div>
        <div className="finance-actions"><Select label="Periode" value={String(period)} onChange={(value) => setPeriod(Number(value))}>
          <option value="7">7 hari terakhir</option><option value="30">30 hari terakhir</option><option value="90">90 hari terakhir</option>
        </Select><LinkButton to="/pengeluaran/baru">Catat pengeluaran</LinkButton></div>
      </div>
      <div className={`finance-reading${busy && data ? " refreshing" : ""}`}>
        <dl className="finance-totals">
          <div className="finance-net"><dt>Selisih kas tercatat</dt><dd><strong className="finance-amount" data-testid="finance-net">{totals ? formatRupiah(totals.net) : unavailable}</strong>
            <p>Uang masuk dikurangi uang keluar pada periode ini.</p></dd></div>
          <div className="finance-flow"><dt><span className="plot-key income" aria-hidden="true" />Pemasukan servis</dt><dd><strong className="finance-amount" data-testid="finance-income">{totals ? formatRupiah(totals.income) : unavailable}</strong>
            <p>{totals ? `${n(totals.invoices)} nota lunas` : "Berdasarkan nota lunas"}</p></dd></div>
          <div className="finance-flow"><dt><span className="plot-key expense" aria-hidden="true" />Pengeluaran</dt><dd><strong className="finance-amount" data-testid="finance-expense">{totals ? formatRupiah(totals.expense) : unavailable}</strong>
            <p>{totals ? `${n(totals.expenses)} catatan pembayaran` : "Berdasarkan kas keluar"}</p></dd></div>
        </dl>
        {days ? <CashbookTrend key={period} days={days} theme={theme} /> : <div className="panel cashbook-placeholder"><h3>Tren uang masuk dan keluar</h3><p role="status">{unavailable}</p></div>}
        <div className="finance-footnote"><p>Pemasukan hanya mencakup servis lunas; pengeluaran berasal dari catatan pembayaran. Selisih kas bukan laba bersih atau saldo rekening bank.</p>
          <LinkButton to="/pengeluaran" secondary>Daftar pengeluaran</LinkButton></div>
      </div>
    </section>
    <section className="finance-operations" aria-labelledby="operations-title" aria-busy={busy}>
      <div className="finance-heading"><div><h2 id="operations-title">Kegiatan bengkel</h2><p>Status saat ini. Jumlah servis selesai mengikuti periode di atas.</p></div></div>
      <div className="board-grid">
        <section className="board-active board-tile" aria-labelledby="board-active-title">
          <h3 id="board-active-title"><Icon name="wrench" size={20} /> WO aktif</h3>
          {data ? <><p className="board-count"><strong className="board-active-number">{n(active)}</strong> WO</p><p className="board-detail">Belum selesai atau dibatalkan.</p></> : <p className="board-state">{unavailable}</p>}
          <LinkButton to="/bengkel" secondary>Buka Bengkel</LinkButton>
        </section>
        <section className="board-completed board-tile" aria-labelledby="board-completed-title">
          <h3 id="board-completed-title"><Icon name="check" size={20} /> Servis selesai</h3>
          {totals ? <><p className="board-count"><strong>{n(totals.completed)}</strong> WO</p><p className="board-detail">Serah terima selama {period} hari.</p></> : <p className="board-state">{unavailable}</p>}
          <LinkButton to="/bengkel" secondary>Lihat pekerjaan</LinkButton>
        </section>
        <section className="board-stock board-tile" aria-labelledby="board-stock-title">
          <h3 id="board-stock-title"><Icon name="box" size={20} /> Stok habis</h3>
          {data && data.part_types > 0 ? <div className="board-stock-reading"><p className="board-count"><strong>{n(data.out_of_stock)}</strong> dari {n(data.part_types)} jenis</p>
            <meter min={0} max={data.part_types} value={data.out_of_stock} aria-label="Jenis suku cadang bersaldo nol" /></div>
            : <p className="board-state">{data ? "Belum ada suku cadang." : unavailable}</p>}
          <LinkButton to="/stok" secondary>Lihat Stok</LinkButton>
        </section>
        <section className="board-receipts board-tile" aria-labelledby="board-receipts-title">
          <h3 id="board-receipts-title"><Icon name="receive" size={20} /> Barang masuk</h3>
          {data ? <><p className="board-count"><strong>{n(data.receipt_drafts)}</strong> draf</p><p className="board-detail">Menunggu finalisasi.</p></> : <p className="board-state">{unavailable}</p>}
          <LinkButton to="/penerimaan" secondary>Lihat Barang Masuk</LinkButton>
        </section>
        <section className="board-status board-ledger" aria-labelledby="board-status-title">
          <h3 id="board-status-title">Status servis</h3>
          {data && Object.keys(data.work_by_status).length ? <><p className="board-detail">Distribusi WO aktif.</p><dl>{breakdown.map(({ status, value }) =>
            <div key={status} style={{ "--stage-share": active ? value / active : 0 } as CSSProperties}><dt>{status === "Draft" ? "Draf" : status}</dt><dd>{n(value)}</dd></div>)}</dl>
            <p className="board-closed"><span>{n(count("Selesai"))} selesai (semua tanggal)</span><span>{n(count("Dibatalkan"))} dibatalkan</span></p></> :
            <p className="board-state">{data ? "Belum ada pekerjaan servis." : unavailable}</p>}
        </section>
        <section className="board-queue board-ledger" aria-labelledby="board-queue-title">
          <h3 id="board-queue-title">Perlu perhatian</h3>
          {data && active > 0 ? <><p className="board-detail">Dari {n(active)} WO yang masih aktif.</p><dl>
            <div className="board-queue-card"><dt><Icon name="clock" size={18} />Menunggu persetujuan</dt><dd><strong>{n(pending)}</strong> WO</dd></div>
            <div className="board-queue-card"><dt><Icon name="box" size={18} />Menunggu barang</dt><dd><strong>{n(count("Menunggu Barang"))}</strong> WO</dd></div>
            <div className="board-queue-card"><dt><span className="board-queue-icon"><Icon name="check" size={18} /></span>Siap diambil</dt><dd><strong>{n(count("Siap Diambil"))}</strong> WO</dd></div>
          </dl><LinkButton to="/bengkel" secondary>Tinjau servis</LinkButton></> : <p className="board-state">{data ? "Belum ada WO aktif untuk ditindaklanjuti." : unavailable}</p>}
        </section>
      </div>
    </section>
  </div>;
}
