import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

export type SalesDay = { date: string; amount: number; invoices: number };
const periods = [7, 30, 90] as const;
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("id-ID");
const shortDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const date = (value: string) => new Date(`${value}T00:00:00Z`);
const dateLabel = (value: string) => shortDate.format(date(value));

// Round to a 1 / 2 / 5 grid without implying precision smaller than a rupiah.
function axisStep(peak: number) {
  const raw = Math.max(peak / 4, 1);
  const base = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((factor) => factor * base >= raw) ?? 10) * base;
}

function SalesPlot({ days }: { days: SalesDay[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const active = index ?? days.reduce((last, day, i) => day.invoices > 0 ? i : last, days.length - 1);
  const selected = days[active];
  const peak = Math.max(...days.map((day) => day.amount));
  const step = axisStep(peak);
  const maximum = step * 4;
  const fraction = (point: number) => point / Math.max(days.length - 1, 1);
  const marks = [...new Set([0, Math.round((days.length - 1) / 2), days.length - 1])];

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const accent = getComputedStyle(element).getPropertyValue("--board-accent").trim();
    const draw = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const points = days.map((day, i) => [fraction(i) * width, height * (1 - day.amount / maximum)]);
      function trace() {
        ctx?.beginPath();
        points.forEach(([x, y], i) => i ? ctx?.lineTo(x, y) : ctx?.moveTo(x, y));
      }
      trace();
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      const shade = ctx.createLinearGradient(0, 0, 0, height);
      shade.addColorStop(0, `${accent}60`);
      shade.addColorStop(1, `${accent}00`);
      ctx.fillStyle = shade;
      ctx.fill();
      trace();
      ctx.lineJoin = "round";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    };
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [days, maximum]);

  function pointAt(x: number, element: HTMLElement) {
    const r = element.getBoundingClientRect();
    return Math.max(0, Math.min(days.length - 1, Math.round((x - r.left) / r.width * (days.length - 1))));
  }

  return <>
    <div className="sales-plot-head">
      <small>Rupiah per hari</small>
      <div className="sales-readout">
        {selected && <><span>{longDate.format(date(selected.date))}</span><strong>{rupiah.format(selected.amount)}</strong></>}
      </div>
    </div>
    <div className="sales-chart">
      <div className="sales-axis" aria-hidden="true">
        {[4, 3, 2, 1, 0].map((i) => <span key={i}>{!peak && i > 0 ? "" : count.format(i * step)}</span>)}
      </div>
      <div className="sales-plot" onPointerMove={(event) => {
        if (event.pointerType !== "touch" && document.activeElement !== range.current) {
          setIndex(pointAt(event.clientX, event.currentTarget));
        }
      }} onPointerLeave={() => {
        if (document.activeElement !== range.current) setIndex(null);
      }}>
        <div className="sales-gridlines" aria-hidden="true">{[0, 1, 2, 3, 4].map((line) => <i key={line} />)}</div>
        <canvas ref={canvas} className="sales-trace" aria-hidden="true" />
        {selected && <div className="sales-crosshair" aria-hidden="true" style={{
          "--sales-x": `${fraction(active) * 100}%`, "--sales-y": `${(1 - selected.amount / maximum) * 100}%`,
        } as CSSProperties}><i /></div>}
        <input ref={range} type="range" className="sales-point-picker" aria-label="Tanggal pada grafik penjualan"
          aria-valuetext={selected ? `${longDate.format(date(selected.date))}, ${rupiah.format(selected.amount)}` : undefined}
          min={0} max={days.length - 1} value={active}
          onClick={(event) => setIndex(pointAt(event.clientX, event.currentTarget))}
          onChange={(event) => setIndex(Number(event.target.value))} />
      </div>
      <div className="sales-dates" aria-hidden="true">{marks.map((i) => <span key={i}>{dateLabel(days[i].date)}</span>)}</div>
    </div>
    <details className="sales-table">
      <summary>Rincian penjualan per hari</summary>
      <div className="sales-table-scroll" role="region" aria-label="Tabel penjualan harian" tabIndex={0}>
        <table><caption className="sr-only">Nota servis lunas per hari</caption>
          <thead><tr><th scope="col">Tanggal</th><th scope="col">Nota</th><th scope="col">Total</th></tr></thead>
          <tbody>{days.map((day) => <tr key={day.date}>
            <th scope="row">{dateLabel(day.date)}</th><td>{count.format(day.invoices)}</td><td>{rupiah.format(day.amount)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </>;
}

export function SalesTrend({ days, busy }: { days?: SalesDay[]; busy: boolean }) {
  const [period, setPeriod] = useState<(typeof periods)[number]>(7);
  const visible = days?.slice(-period);
  const total = visible?.reduce((sum, day) => sum + day.amount, 0);
  const invoices = visible?.reduce((sum, day) => sum + day.invoices, 0);

  return <section className="board-sales" aria-labelledby="board-sales-title" aria-busy={busy}>
    <header className="board-sales-head">
      <div><h2 id="board-sales-title">Penjualan servis</h2><p>Nilai nota servis yang sudah dibayar.</p></div>
      <label className="sales-period">Periode
        <select value={period} onChange={(event) => setPeriod(Number(event.target.value) as typeof period)}>
          {periods.map((days) => <option key={days} value={days}>{days} hari</option>)}
        </select>
      </label>
    </header>
    <div className="sales-total">
      <strong>{total === undefined ? "Belum tersedia" : rupiah.format(total)}</strong>
      {!!visible?.length && <span>{dateLabel(visible[0].date)} sampai {longDate.format(date(visible[visible.length - 1].date))}</span>}
    </div>
    {visible?.length ? <>
      {!invoices && <p className="sales-zero">Belum ada nota lunas dalam periode ini.</p>}
      <SalesPlot key={period} days={visible} />
    </> : <div className="sales-empty">
      <strong>{busy ? "Memuat penjualan…" : "Data penjualan belum tersedia"}</strong>
      <p>{busy ? "Mengambil data dari server bengkel." : "Gunakan Muat ulang untuk mencoba lagi."}</p>
    </div>}
  </section>;
}
