import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { api } from "../api";
import { fmtNs } from "../format";
import { useAsync, useWidth } from "../hooks";
import type { TimelineResponse, TimelineSample } from "../types";
import { ErrorNote, Skeleton, btn, cx } from "./ui";

/**
 * Marey train graph of recorded activations.
 *
 * Stations run top to bottom: RELEASE (timer fired on schedule), WAKE (thread
 * started running), END (work finished). Time runs left to right. Each path is
 * one activation exactly as the agent recorded it: release_ns -> wake_ns ->
 * end_ns. A steep path is a punctual train; a path that leans right is a train
 * running late. Nothing is interpolated or smoothed.
 */

const STATIONS = ["RELEASE", "WAKE", "END"] as const;

export function isDrawable(s: TimelineSample): boolean {
  return s.release_ns > 0 && s.wake_ns >= s.release_ns && s.end_ns >= s.wake_ns;
}

/** Time span a window needs on its own: first release to the last end or deadline. */
export function naturalSpan(d: TimelineResponse): number {
  const ok = d.samples.filter(isDrawable);
  if (!ok.length) return 1;
  const t0 = ok[0].release_ns;
  return Math.max(1, ok.reduce((m, s) => Math.max(m, s.end_ns, s.release_ns + d.deadline_ns), t0 + 1) - t0);
}

export interface TrainGraphProps {
  runId: string;
  count?: number;
  height?: number;
  compact?: boolean;
  title?: string;
  /** Lock the time axis span (ns) so stacked graphs share a scale. */
  spanNs?: number;
  onData?: (d: TimelineResponse) => void;
}

export function TrainGraph({ runId, count = 48, height = 260, compact = false, title, spanNs, onData }: TrainGraphProps) {
  const [start, setStart] = useState<number | null>(null);
  useEffect(() => setStart(null), [runId]);
  const tl = useAsync((s) => api.timeline(runId, { start, count }, s), [runId, start, count]);
  useEffect(() => {
    if (tl.data && onData) onData(tl.data);
  }, [tl.data, onData]);

  if (tl.error && !tl.data) return <ErrorNote error={tl.error} retry={tl.reload} what="the recorded timeline" />;
  if (!tl.data) return <Skeleton className="w-full" label="Loading recorded activations" />;
  return (
    <TrainGraphView
      data={tl.data}
      loading={tl.loading}
      height={height}
      compact={compact}
      title={title}
      spanNs={spanNs}
      onWindow={(s) => setStart(s)}
    />
  );
}

export function TrainGraphView({
  data,
  loading = false,
  height = 260,
  compact = false,
  title,
  spanNs,
  onWindow,
}: {
  data: TimelineResponse;
  loading?: boolean;
  height?: number;
  compact?: boolean;
  title?: string;
  spanNs?: number;
  onWindow?: (start: number | null) => void;
}) {
  const uid = useId();
  const [ref, width] = useWidth<HTMLDivElement>(900);
  const [showTable, setShowTable] = useState(false);
  const drawable = useMemo(() => data.samples.filter(isDrawable), [data.samples]);
  const dropped = data.samples.length - drawable.length;

  const worstIdx = drawable.findIndex((s) => s.seq === data.worst_seq);
  const [sel, setSel] = useState<number>(() => Math.max(0, worstIdx));
  useEffect(() => {
    const w = drawable.findIndex((s) => s.seq === data.worst_seq);
    const firstLate = drawable.findIndex((s) => s.miss);
    setSel(w >= 0 ? w : firstLate >= 0 ? firstLate : 0);
  }, [data.start, data.run_id, drawable, data.worst_seq]);

  const gutter = compact ? 64 : 78;
  const padR = 14;
  const top = 18;
  const axisH = 26;
  const plotW = Math.max(120, width - gutter - padR);
  const plotH = height - top - axisH;
  const yOf = [top, top + plotH * 0.5, top + plotH];

  const t0 = drawable.length ? drawable[0].release_ns : 0;
  const lastEnd = drawable.reduce((m, s) => Math.max(m, s.end_ns, s.release_ns + data.deadline_ns), t0 + 1);
  const span = spanNs ?? Math.max(1, lastEnd - t0);
  const x = (t: number) => gutter + ((t - t0) / span) * plotW;

  const ticks = useMemo(() => {
    const ms = span / 1e6;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const target = Math.max(3, Math.floor(plotW / 110));
    const step = steps.find((s) => ms / s <= target) ?? 1000;
    const out: number[] = [];
    for (let v = 0; v <= ms + 1e-9; v += step) out.push(v);
    return out;
  }, [span, plotW]);

  const late = drawable.filter((s) => s.miss).length;
  const selected = drawable[sel];
  const atStart = data.start <= 0;
  const atEnd = data.start + data.count >= data.total;
  const first = drawable[0]?.seq ?? data.start;
  const last = drawable[drawable.length - 1]?.seq ?? data.start + data.count - 1;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!drawable.length) return;
    const k = e.key;
    if (k === "ArrowRight") setSel((i) => Math.min(drawable.length - 1, i + 1));
    else if (k === "ArrowLeft") setSel((i) => Math.max(0, i - 1));
    else if (k === "Home") setSel(0);
    else if (k === "End") setSel(drawable.length - 1);
    else if (k === "PageDown" && !atEnd) onWindow?.(Math.min(data.total - data.count, data.start + data.count));
    else if (k === "PageUp" && !atStart) onWindow?.(Math.max(0, data.start - data.count));
    else return;
    e.preventDefault();
  };

  const pickAt = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left;
    const t = t0 + ((px - gutter) / plotW) * span;
    let best = 0;
    let bestD = Infinity;
    drawable.forEach((s, i) => {
      const mid = s.release_ns <= t && t <= s.end_ns ? 0 : Math.min(Math.abs(s.release_ns - t), Math.abs(s.end_ns - t));
      const d = mid + Math.abs(s.release_ns - t) * 0.001;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setSel(best);
  };

  const graphLabel =
    `${title ?? "Train graph"}: activations ${first} to ${last} of ${data.total.toLocaleString()}, ` +
    `${late} of ${drawable.length} late. Arrow keys select an activation; Page Up and Page Down move the window.`;

  return (
    <div className="min-w-0">
      {!compact && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] text-muted num">
            Activations <span className="text-ink">{first.toLocaleString()}–{last.toLocaleString()}</span> of{" "}
            {data.total.toLocaleString()} · <span className="text-late">{late} late</span> in window ·{" "}
            period {fmtNs(data.period_ns)} · deadline {fmtNs(data.deadline_ns)}
            {loading && <span className="ml-2 text-faint">updating…</span>}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className={btn.ghost} disabled={atStart} onClick={() => onWindow?.(Math.max(0, data.start - data.count))}>
              <span aria-hidden="true">◀</span> Earlier
            </button>
            <button type="button" className={btn.ghost} disabled={atEnd} onClick={() => onWindow?.(Math.min(data.total - data.count, data.start + data.count))}>
              Later <span aria-hidden="true">▶</span>
            </button>
            <button type="button" className={btn.ghost} onClick={() => onWindow?.(null)}>
              Jump to worst
            </button>
            <button type="button" className={btn.ghost} aria-pressed={showTable} onClick={() => setShowTable((v) => !v)}>
              {showTable ? "Hide data table" : "Data table"}
            </button>
          </div>
        </div>
      )}

      <div
        ref={ref}
        role="group"
        tabIndex={0}
        aria-label={graphLabel}
        aria-describedby={`${uid}-readout`}
        onKeyDown={onKey}
        className="grid-field relative w-full min-w-0 overflow-hidden rounded-md border border-rule bg-ground"
      >
        {drawable.length === 0 ? (
          <div className="flex items-center justify-center p-6 text-center text-[14px] text-muted" style={{ height }}>
            This window has no activation with complete release, wake and end timestamps, so no path can be drawn.
          </div>
        ) : (
          <svg
            width={width}
            height={height}
            className="block cursor-crosshair select-none"
            aria-hidden="true"
            onMouseMove={(e) => pickAt(e.clientX, e.currentTarget.getBoundingClientRect())}
            onClick={(e) => pickAt(e.clientX, e.currentTarget.getBoundingClientRect())}
          >
            {/* station rules */}
            {STATIONS.map((st, i) => (
              <g key={st}>
                <line x1={gutter} x2={gutter + plotW} y1={yOf[i]} y2={yOf[i]} stroke="var(--color-rule-strong)" strokeWidth={1} />
                <text x={gutter - 10} y={yOf[i] + 4} textAnchor="end" className="fill-muted font-cond" fontSize={compact ? 11 : 12} fontWeight={600} letterSpacing="0.06em">
                  {st}
                </text>
              </g>
            ))}
            {/* time axis */}
            {ticks.map((ms) => {
              const tx = gutter + ((ms * 1e6) / span) * plotW;
              if (tx > gutter + plotW + 0.5) return null;
              return (
                <g key={ms}>
                  <line x1={tx} x2={tx} y1={top} y2={top + plotH + 4} stroke="var(--color-rule)" strokeDasharray="2 4" />
                  <text x={tx} y={height - 8} textAnchor="middle" className="fill-faint num" fontSize={11}>
                    {ms === 0 ? "0" : `+${ms < 1 ? ms.toFixed(1) : ms} ms`}
                  </text>
                </g>
              );
            })}
            {/* scheduled releases and deadlines */}
            {drawable.map((s) => {
              const xr = x(s.release_ns);
              const xd = x(s.release_ns + data.deadline_ns);
              return (
                <g key={`t${s.seq}`}>
                  <line x1={xr} x2={xr} y1={yOf[0] - 5} y2={yOf[0]} stroke="var(--color-faint)" />
                  {xd <= gutter + plotW + 0.5 && <line x1={xd} x2={xd} y1={yOf[2]} y2={yOf[2] + 6} stroke="var(--color-caution)" strokeWidth={1.25} />}
                </g>
              );
            })}
            {/* activation paths: on-time first, late on top, selected last */}
            {[false, true].map((lateLayer) =>
              drawable.map((s, i) =>
                Boolean(s.miss) === lateLayer && i !== sel ? (
                  <polyline
                    key={`p${s.seq}`}
                    points={`${x(s.release_ns)},${yOf[0]} ${x(s.wake_ns)},${yOf[1]} ${x(s.end_ns)},${yOf[2]}`}
                    fill="none"
                    stroke={s.miss ? "var(--color-late)" : "var(--color-ontime)"}
                    strokeOpacity={s.miss ? 0.9 : 0.65}
                    strokeWidth={s.miss ? 2 : 1}
                    strokeLinejoin="round"
                  />
                ) : null,
              ),
            )}
            {selected && (
              <g>
                <line
                  x1={x(selected.release_ns + data.deadline_ns)}
                  x2={x(selected.release_ns + data.deadline_ns)}
                  y1={yOf[0]}
                  y2={yOf[2] + 6}
                  stroke="var(--color-caution)"
                  strokeDasharray="3 3"
                  strokeOpacity={0.8}
                />
                <polyline
                  points={`${x(selected.release_ns)},${yOf[0]} ${x(selected.wake_ns)},${yOf[1]} ${x(selected.end_ns)},${yOf[2]}`}
                  fill="none"
                  stroke="var(--color-signal)"
                  strokeWidth={3}
                  strokeLinejoin="round"
                />
                {[selected.release_ns, selected.wake_ns, selected.end_ns].map((t, i) => (
                  <circle key={i} cx={x(t)} cy={yOf[i]} r={3.5} fill="var(--color-ground)" stroke="var(--color-signal)" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
        )}
      </div>

      {selected && (
        <div id={`${uid}-readout`} aria-live="polite" className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border border-rule bg-sheet-2 px-3 py-2 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
          <Read k="Activation" v={`#${selected.seq.toLocaleString()}`} />
          <Read k="Wake latency" v={fmtNs(selected.latency_ns)} />
          <Read k="Execution" v={fmtNs(selected.exec_ns)} />
          <Read k="Response" v={fmtNs(selected.response_ns)} />
          <Read k="Deadline" v={fmtNs(data.deadline_ns)} />
          <div>
            <span className="tt-head block">Status</span>
            <span className={cx("font-cond font-semibold", selected.miss ? "text-late" : "text-ontime")}>
              <span aria-hidden="true">{selected.miss ? "▲ " : "● "}</span>
              {selected.miss ? `Late by ${fmtNs(selected.response_ns - data.deadline_ns)}` : "On time"}
            </span>
          </div>
        </div>
      )}

      {!compact && <Legend />}

      {dropped > 0 && (
        <p className="mt-2 text-[13px] text-caution">
          <span aria-hidden="true">◐ </span>
          {dropped} activation{dropped === 1 ? "" : "s"} in this window lack monotonic release, wake and end timestamps and
          are not drawn. No points are estimated.
        </p>
      )}

      {!compact && (
        <DensityStrip data={data} onPick={(s) => onWindow?.(s)} />
      )}

      {showTable && (
        <div className="mt-3 max-h-80 overflow-auto rounded-md border border-rule">
          <table className="w-full text-[13px]">
            <caption className="sr-only">Recorded activations {first} to {last}</caption>
            <thead className="sticky top-0 bg-sheet-2">
              <tr>
                {["#", "Release (ms from window start)", "Wake latency", "Execution", "Response", "Status"].map((h) => (
                  <th key={h} scope="col" className="tt-head px-3 py-2 text-left">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.samples.map((s) => (
                <tr key={s.seq} className="border-t border-rule">
                  <td className="px-3 py-1.5">{s.seq}</td>
                  <td className="px-3 py-1.5">{((s.release_ns - (data.samples[0]?.release_ns ?? 0)) / 1e6).toFixed(3)}</td>
                  <td className="px-3 py-1.5">{fmtNs(s.latency_ns)}</td>
                  <td className="px-3 py-1.5">{fmtNs(s.exec_ns)}</td>
                  <td className="px-3 py-1.5">{fmtNs(s.response_ns)}</td>
                  <td className={cx("px-3 py-1.5 font-cond font-semibold", s.miss ? "text-late" : "text-ontime")}>{s.miss ? "▲ Late" : "● On time"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Read({ k, v }: { k: string; v: string }) {
  return (
    <div className="min-w-0">
      <span className="tt-head block">{k}</span>
      <span className="font-cond text-[15px] font-semibold num">{v}</span>
    </div>
  );
}

export function Legend() {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted" aria-label="Train graph legend">
      <li className="flex items-center gap-2">
        <svg width="22" height="8" aria-hidden="true"><line x1="0" y1="4" x2="22" y2="4" stroke="var(--color-ontime)" strokeWidth="1" /></svg>
        On-time activation
      </li>
      <li className="flex items-center gap-2">
        <svg width="22" height="8" aria-hidden="true"><line x1="0" y1="4" x2="22" y2="4" stroke="var(--color-late)" strokeWidth="2.5" /></svg>
        Late activation (missed deadline)
      </li>
      <li className="flex items-center gap-2">
        <svg width="10" height="10" aria-hidden="true"><line x1="5" y1="0" x2="5" y2="10" stroke="var(--color-caution)" strokeWidth="2" /></svg>
        Deadline
      </li>
      <li className="flex items-center gap-2">
        <svg width="22" height="8" aria-hidden="true"><line x1="0" y1="4" x2="22" y2="4" stroke="var(--color-signal)" strokeWidth="3" /></svg>
        Selected
      </li>
    </ul>
  );
}

/** Whole-run overview: miss fraction per bucket. Click a bucket to move the train graph window there. */
export function DensityStrip({ data, onPick }: { data: TimelineResponse; onPick?: (start: number) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>(900);
  const h = 34;
  const n = data.density.length;
  if (!n) return null;
  const bw = width / n;
  const ws = (data.start / data.total) * width;
  const ww = Math.max(3, (data.count / data.total) * width);
  const totalMiss = data.density.reduce((a, b) => a + b.miss_fraction * (b.end - b.start), 0);
  return (
    <div className="mt-4">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="tt-head">Whole run · miss density</span>
        <span className="text-[12px] text-faint num">
          {Math.round(totalMiss).toLocaleString()} late of {data.total.toLocaleString()} · click to move the window
        </span>
      </div>
      <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
        <svg
          width={width}
          height={h}
          className="block cursor-pointer rounded-sm bg-ground"
          role="img"
          aria-label={`Miss density across all ${data.total} activations; the highlighted span is the window shown above.`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const frac = (e.clientX - r.left) / r.width;
            const centre = Math.round(frac * data.total);
            onPick?.(Math.max(0, Math.min(data.total - data.count, centre - Math.floor(data.count / 2))));
          }}
        >
          {data.density.map((b, i) => {
            const bh = Math.max(b.miss_fraction > 0 ? 2 : 0, b.miss_fraction * (h - 4));
            return <rect key={i} x={i * bw} y={h - bh} width={Math.max(1, bw - 0.5)} height={bh} fill="var(--color-late)" fillOpacity={0.35 + 0.55 * b.miss_fraction} />;
          })}
          <rect x={ws} y={0.5} width={ww} height={h - 1} fill="none" stroke="var(--color-signal)" strokeWidth={1.5} rx={2} />
        </svg>
      </div>
    </div>
  );
}
