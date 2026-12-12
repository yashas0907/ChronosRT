import { useMemo, useState } from "react";
import { fmtNs, fmtSignedPct, shortRun } from "../format";
import { useWidth } from "../hooks";
import type { TrendPoint } from "../types";
import { cx } from "./ui";

/** Histogram of a recorded metric with the deadline marked. Bins past the deadline are drawn in delay red. */
export function Histogram({
  title,
  edges,
  counts,
  deadlineNs,
  height = 180,
}: {
  title: string;
  edges: number[];
  counts: number[];
  deadlineNs?: number;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(480);
  const [hover, setHover] = useState<number | null>(null);
  if (!counts.length) return <p className="text-[14px] text-muted">No samples recorded.</p>;
  const pad = { l: 8, r: 8, t: 10, b: 24 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const max = Math.max(...counts, 1);
  const lo = edges[0];
  const hi = edges[edges.length - 1];
  const xs = (v: number) => pad.l + ((v - lo) / (hi - lo || 1)) * w;
  const bw = w / counts.length;
  const total = counts.reduce((a, b) => a + b, 0);
  const late = counts.reduce((a, c, i) => a + (deadlineNs !== undefined && edges[i] >= deadlineNs ? c : 0), 0);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2">
        <span className="tt-head">{title}</span>
        <span className="text-[12px] text-faint num">
          {fmtNs(lo)} – {fmtNs(hi)}
        </span>
      </figcaption>
      <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${title}: ${total} samples from ${fmtNs(lo)} to ${fmtNs(hi)}${deadlineNs !== undefined ? `; ${late} in bins at or past the ${fmtNs(deadlineNs)} deadline` : ""}.`}
          onMouseLeave={() => setHover(null)}
        >
          <line x1={pad.l} x2={pad.l + w} y1={pad.t + h} y2={pad.t + h} stroke="var(--color-rule-strong)" />
          {counts.map((c, i) => {
            const bh = (c / max) * h;
            const past = deadlineNs !== undefined && edges[i] >= deadlineNs;
            return (
              <rect
                key={i}
                data-testid="hist-bar"
                data-late={past ? "true" : "false"}
                x={pad.l + i * bw + 0.5}
                y={pad.t + h - bh}
                width={Math.max(1, bw - 1.5)}
                height={Math.max(c > 0 ? 1.5 : 0, bh)}
                rx={1}
                fill={past ? "var(--color-late)" : "var(--color-muted)"}
                fillOpacity={hover === i ? 1 : past ? 0.85 : 0.55}
                onMouseEnter={() => setHover(i)}
              />
            );
          })}
          {deadlineNs !== undefined && deadlineNs >= lo && deadlineNs <= hi && (
            <g>
              <line x1={xs(deadlineNs)} x2={xs(deadlineNs)} y1={pad.t - 4} y2={pad.t + h} stroke="var(--color-caution)" strokeWidth={1.5} strokeDasharray="4 3" />
              <text x={xs(deadlineNs) + 4} y={pad.t + 6} className="fill-caution font-cond" fontSize={11} fontWeight={600}>
                deadline
              </text>
            </g>
          )}
          <text x={pad.l} y={height - 6} className="fill-faint num" fontSize={11}>
            {fmtNs(lo)}
          </text>
          <text x={pad.l + w} y={height - 6} textAnchor="end" className="fill-faint num" fontSize={11}>
            {fmtNs(hi)}
          </text>
        </svg>
        {hover !== null && (
          <div className="pointer-events-none absolute top-0 right-0 rounded-sm border border-rule bg-sheet-2 px-2 py-1 text-[12px] num">
            {fmtNs(edges[hover])}–{fmtNs(edges[hover + 1])}: <b>{counts[hover]}</b>
          </div>
        )}
      </div>
    </figure>
  );
}

/** A recorded metric across the run's sequence. Every miss is kept by the API's downsampler. */
export function SeriesChart({
  title,
  seq,
  values,
  miss,
  deadlineNs,
  height = 180,
}: {
  title: string;
  seq: number[];
  values: number[];
  miss: number[];
  deadlineNs?: number;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(600);
  if (!values.length) return <p className="text-[14px] text-muted">No samples recorded.</p>;
  const pad = { l: 8, r: 8, t: 10, b: 22 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const max = Math.max(...values, deadlineNs ?? 0, 1);
  const s0 = seq[0];
  const s1 = seq[seq.length - 1] || 1;
  const xs = (s: number) => pad.l + ((s - s0) / (s1 - s0 || 1)) * w;
  const ys = (v: number) => pad.t + h - (v / max) * h;
  const misses = miss.reduce((a, b) => a + b, 0);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2">
        <span className="tt-head">{title}</span>
        <span className="text-[12px] text-faint num">peak {fmtNs(Math.max(...values))}</span>
      </figcaption>
      <div ref={ref} className="w-full min-w-0 overflow-hidden">
        <svg width={width} height={height} role="img" aria-label={`${title}: ${values.length} plotted samples, ${misses} misses, peak ${fmtNs(Math.max(...values))}.`}>
          {deadlineNs !== undefined && (
            <line x1={pad.l} x2={pad.l + w} y1={ys(deadlineNs)} y2={ys(deadlineNs)} stroke="var(--color-caution)" strokeDasharray="4 3" />
          )}
          {values.map((v, i) => (
            <circle
              key={i}
              data-testid={miss[i] ? "miss-point" : undefined}
              cx={xs(seq[i])}
              cy={ys(v)}
              r={miss[i] ? 1.8 : 1.2}
              fill={miss[i] ? "var(--color-late)" : "var(--color-ontime)"}
              fillOpacity={miss[i] ? 0.8 : 0.6}
            />
          ))}
          <text x={pad.l} y={height - 6} className="fill-faint num" fontSize={11}>
            #{s0}
          </text>
          <text x={pad.l + w} y={height - 6} textAnchor="end" className="fill-faint num" fontSize={11}>
            #{s1}
          </text>
        </svg>
      </div>
    </figure>
  );
}

/** Exec p50 across genuine QNX runs, in recorded order. Synthetic runs are excluded, never blended. */
export function TrendChart({ points, onSelect }: { points: TrendPoint[]; onSelect?: (id: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>(400);
  const genuine = useMemo(() => points.filter((p) => p.source === "qnx-vm" || p.source === "qnx-hw").filter((p) => p.exec_p50 !== null), [points]);
  const [hover, setHover] = useState<number | null>(null);
  if (genuine.length < 2) return <p className="text-[14px] text-muted">At least two genuine QNX runs are needed to draw a trend.</p>;
  const height = 120;
  const pad = { l: 6, r: 6, t: 12, b: 18 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const vals = genuine.map((p) => p.exec_p50 as number);
  const max = Math.max(...vals) * 1.08;
  const xs = (i: number) => pad.l + (i / (genuine.length - 1)) * w;
  const ys = (v: number) => pad.t + h - (v / max) * h;
  const hp = hover !== null ? genuine[hover] : null;
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 flex items-baseline justify-between">
        <span className="tt-head">Exec p50 · genuine QNX runs</span>
        <span className="text-[12px] text-faint">{genuine.length} runs, oldest left</span>
      </figcaption>
      <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
        <svg width={width} height={height} role="img" aria-label={`Execution p50 across ${genuine.length} genuine QNX runs, from ${fmtNs(vals[0])} to ${fmtNs(vals[vals.length - 1])}.`} onMouseLeave={() => setHover(null)}>
          <polyline points={genuine.map((p, i) => `${xs(i)},${ys(p.exec_p50 as number)}`).join(" ")} fill="none" stroke="var(--color-muted)" strokeWidth={1.5} />
          {genuine.map((p, i) => (
            <circle
              key={p.run_id}
              cx={xs(i)}
              cy={ys(p.exec_p50 as number)}
              r={hover === i ? 5 : 3.5}
              fill={hover === i ? "var(--color-signal)" : "var(--color-sheet)"}
              stroke={hover === i ? "var(--color-signal)" : "var(--color-ink)"}
              strokeWidth={1.5}
              className={cx(onSelect && "cursor-pointer")}
              onMouseEnter={() => setHover(i)}
              onClick={() => onSelect?.(p.run_id)}
            />
          ))}
        </svg>
        {hp && (
          <div className="pointer-events-none absolute top-0 right-0 rounded-sm border border-rule bg-sheet-2 px-2 py-1 text-[12px] num">
            {shortRun(hp.run_id)} · {fmtNs(hp.exec_p50)} · agent {hp.agent_version ?? "?"}
          </div>
        )}
      </div>
    </figure>
  );
}

/**
 * Delta with its bootstrap 95% CI against the gate threshold band.
 * The band is ±threshold; a CI entirely outside the band is significant beyond the threshold.
 */
export function DeltaCI({
  deltaPct,
  ciLowPct,
  ciHighPct,
  thresholdPct,
  label,
}: {
  deltaPct: number | null;
  ciLowPct: number | null;
  ciHighPct: number | null;
  thresholdPct: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(200);
  if (deltaPct === null || ciLowPct === null || ciHighPct === null) return <span className="text-muted">n/a</span>;
  const lim = Math.max(Math.abs(ciLowPct), Math.abs(ciHighPct), Math.abs(deltaPct), thresholdPct) * 1.15 || 1;
  const h = 26;
  const xs = (v: number) => ((v + lim) / (2 * lim)) * width;
  const tone = deltaPct > 0 && ciLowPct > 0 ? "var(--color-late)" : deltaPct < 0 && ciHighPct < 0 ? "var(--color-improve)" : "var(--color-muted)";
  return (
    <div ref={ref} className="w-full min-w-[120px] overflow-hidden">
      <svg width={width} height={h} role="img" aria-label={`${label}: ${fmtSignedPct(deltaPct)}, 95% CI ${fmtSignedPct(ciLowPct)} to ${fmtSignedPct(ciHighPct)}, threshold ±${thresholdPct.toFixed(1)}%.`}>
        <rect x={xs(-thresholdPct)} y={4} width={xs(thresholdPct) - xs(-thresholdPct)} height={h - 8} fill="var(--color-rule)" rx={2} />
        <line x1={xs(0)} x2={xs(0)} y1={2} y2={h - 2} stroke="var(--color-faint)" />
        <line x1={xs(ciLowPct)} x2={xs(ciHighPct)} y1={h / 2} y2={h / 2} stroke={tone} strokeWidth={2} />
        <line x1={xs(ciLowPct)} x2={xs(ciLowPct)} y1={h / 2 - 5} y2={h / 2 + 5} stroke={tone} strokeWidth={2} />
        <line x1={xs(ciHighPct)} x2={xs(ciHighPct)} y1={h / 2 - 5} y2={h / 2 + 5} stroke={tone} strokeWidth={2} />
        <circle cx={xs(deltaPct)} cy={h / 2} r={4} fill={tone} />
      </svg>
    </div>
  );
}
