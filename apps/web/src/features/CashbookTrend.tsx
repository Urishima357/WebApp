import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { axisStep, calendarLabel, formatRupiah, plotFraction } from "../lib/finance.ts";
import type { FinancialDay } from "../lib/finance.ts";

const axisNumber = new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 });
const series = [{ key: "income", label: "Pemasukan servis" }, { key: "expense", label: "Pengeluaran" }] as const;

export function CashbookTrend({ days, theme }: { days: FinancialDay[]; theme: "light" | "dark" }) {
  const title = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<number>();
  const lastActivity = days.reduce((last, day, i) => day.expenses || day.paid_invoices ? i : last, days.length - 1);
  const current = Math.min(index ?? lastActivity, days.length - 1);
  const [cursorVisible, showCursor] = useState(false);
  const day = days[current];
  const fraction = (i: number) => i / (days.length - 1);
  const latest = [...new Set([0, Math.floor(days.length / 2), days.length - 1])];
  const peak = days.reduce((max, point) => [max, BigInt(point.income), BigInt(point.expense)].reduce((a, b) => a > b ? a : b), 0n);
  const step = axisStep(peak);
  const limit = step * 4n;

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!ctx || !element) return;
    const draw = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.min(3, window.devicePixelRatio || 1);
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const style = getComputedStyle(element);
      for (const { key } of series) {
        ctx.strokeStyle = style.getPropertyValue(`--plot-${key}`).trim();
        ctx.lineWidth = 2;
        ctx.lineJoin = "round";
        ctx.setLineDash(key === "expense" ? [6, 4] : []);
        ctx.beginPath();
        days.forEach((row, i) => {
          const x = 1 + i * (width - 2) / (days.length - 1);
          const y = 1 + (height - 2) * (1 - plotFraction(BigInt(row[key]), limit));
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.stroke();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [days, limit, theme]);

  const pointAt = (x: number, element: HTMLElement) => {
    const bounds = element.getBoundingClientRect();
    return Math.max(0, Math.min(days.length - 1, Math.round((x - bounds.left) / bounds.width * (days.length - 1))));
  };
  const empty = !days.some((row) => row.expenses || row.paid_invoices);

  return <section className="cashbook-trend panel" aria-labelledby={title}>
    <div className="cashbook-trend-head"><div><h2 id={title}>Tren uang masuk dan keluar</h2><p>Rupiah per hari · WIB</p></div>
      {!empty && <ul className="cashbook-legend" aria-label="Keterangan garis">{series.map(({ key, label }) => <li key={key}>
        <span className={`plot-key ${key}`} aria-hidden="true" />{label}</li>)}</ul>}
    </div>
    {empty ? <div className="cashbook-plot-empty"><p><strong>Belum ada arus kas tercatat pada periode ini.</strong></p>
      <p>Nota servis yang lunas dan pengeluaran yang dicatat akan muncul di sini.</p></div> : <>
      <div className="cashbook-reading" aria-hidden="true"><time dateTime={day.date}>{calendarLabel(day.date)}</time>
        {series.map(({ key, label }) => <div key={key}><span className={`plot-key ${key}`} />{label} <strong>{formatRupiah(day[key])}</strong></div>)}
      </div>
      <div className="cashbook-chart">
        <div className="cashbook-axis" aria-hidden="true">{[4n, 3n, 2n, 1n, 0n].map((level) => <span key={String(level)}>{axisNumber.format(step * level)}</span>)}</div>
        <div className="cashbook-plot" style={{ "--plot-x": `${fraction(current) * 100}%` } as CSSProperties}
          onPointerMove={(event) => {
            if (event.pointerType !== "touch" && document.activeElement !== slider.current) {
              setIndex(pointAt(event.clientX, event.currentTarget)); showCursor(true);
            }
          }}
          onPointerLeave={() => { if (document.activeElement !== slider.current) { setIndex(undefined); showCursor(false); } }}>
          {cursorVisible && <div className="cashbook-tooltip" aria-hidden="true" data-align={fraction(current) > .5 ? "end" : "start"}>
            <strong>{calendarLabel(day.date)}</strong><span>Masuk: {formatRupiah(day.income)}</span><span>Keluar: {formatRupiah(day.expense)}</span>
          </div>}
          <div className="cashbook-lines" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <i key={i} />)}</div>
          <canvas ref={canvas} className="cashbook-trace" aria-hidden="true" />
          <div className="cashbook-crosshair" aria-hidden="true">{series.map(({ key }) => <i key={key} className={key}
            style={{ top: `${100 * (1 - plotFraction(BigInt(day[key]), limit))}%` }} />)}</div>
          <input ref={slider} type="range" aria-label="Tanggal pada grafik arus kas" min={0} max={days.length - 1} value={current}
            aria-valuetext={`${calendarLabel(day.date)}: pemasukan servis ${formatRupiah(day.income)}, pengeluaran ${formatRupiah(day.expense)}`}
            onFocus={() => showCursor(true)} onBlur={() => showCursor(false)} onKeyDown={(event) => { if (event.key === "Escape") showCursor(false); }}
            onChange={(event) => { setIndex(Number(event.target.value)); showCursor(true); }} />
        </div>
        <div className="cashbook-dates" aria-hidden="true">{latest.map((i) => <span key={i}>{calendarLabel(days[i].date, true)}</span>)}</div>
      </div>
      <details className="cashbook-data">
        <summary>Lihat tabel harian</summary>
        <table><caption className="sr-only">Pemasukan servis dan pengeluaran per hari, waktu Jakarta</caption><thead><tr>
          <th scope="col">Tanggal</th><th scope="col">Pemasukan servis</th><th scope="col">Pengeluaran</th></tr></thead>
          <tbody>{days.map((row) => <tr key={row.date}>
            <th scope="row"><time dateTime={row.date}>{calendarLabel(row.date, true)}</time></th>
            <td>{formatRupiah(row.income)}</td><td>{formatRupiah(row.expense)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </>}
  </section>;
}
