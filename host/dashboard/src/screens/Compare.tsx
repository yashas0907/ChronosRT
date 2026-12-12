import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, urls, type CompareParams } from "../api";
import { DeltaCI } from "../components/Charts";
import { EvidenceChain, Findings } from "../components/Evidence";
import { TrainGraph, naturalSpan } from "../components/TrainGraph";
import {
  CopyButton,
  Empty,
  ErrorNote,
  Field,
  OutcomeMark,
  Panel,
  Skeleton,
  SourceTag,
  VerdictMark,
  btn,
  cx,
  inputCls,
} from "../components/ui";
import { METRIC_LABEL, fmtNs, fmtPct, fmtPp, fmtSignedPct, shortRun, sourceInfo, verdictInfo } from "../format";
import { useAsync } from "../hooks";
import type { Evaluation, RunMeta, TimelineResponse } from "../types";

export interface CompareSel {
  b: string | null;
  c: string | null;
  aa: string | null;
}

export function Compare({ sel, onChange }: { sel: CompareSel; onChange: (s: CompareSel) => void }) {
  const runs = useAsync((s) => api.listRuns(s), []);
  const [opts, setOpts] = useState({ percentile: 99, threshold_pct: 10, miss_rate_tolerance: 0 });
  const [draft, setDraft] = useState(opts);
  const ready = Boolean(sel.b && sel.c);
  const params: CompareParams = { baseline: sel.b ?? "", candidate: sel.c ?? "", aa: sel.aa, ...opts };
  const ev = useAsync((s) => api.compare(params, s), [sel.b, sel.c, sel.aa, opts.percentile, opts.threshold_pct, opts.miss_rate_tolerance], !ready);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setOpts(draft);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Panel eyebrow="Baseline against candidate" title="Choose the runs">
        {runs.error ? (
          <ErrorNote error={runs.error} retry={runs.reload} what="runs" />
        ) : !runs.data ? (
          <Skeleton className="h-24" />
        ) : (
          <form onSubmit={submit} className="grid gap-3 md:grid-cols-3 xl:grid-cols-[repeat(3,minmax(0,1fr))_repeat(3,6.5rem)_auto] xl:items-end">
            <RunSelect id="cmp-b" label="Baseline" runs={runs.data} value={sel.b} onChange={(v) => onChange({ ...sel, b: v })} />
            <RunSelect id="cmp-c" label="Candidate" runs={runs.data} value={sel.c} onChange={(v) => onChange({ ...sel, c: v })} />
            <RunSelect id="cmp-aa" label="A/A repeat of baseline" runs={runs.data} value={sel.aa} optional onChange={(v) => onChange({ ...sel, aa: v })} />
            <Field label="Tail percentile" htmlFor="cmp-pct">
              <input id="cmp-pct" type="number" min={50} max={99.99} step={0.1} className={inputCls} value={draft.percentile} onChange={(e) => setDraft({ ...draft, percentile: Number(e.target.value) })} />
            </Field>
            <Field label="Threshold %" htmlFor="cmp-thr">
              <input id="cmp-thr" type="number" min={0} step={0.5} className={inputCls} value={draft.threshold_pct} onChange={(e) => setDraft({ ...draft, threshold_pct: Number(e.target.value) })} />
            </Field>
            <Field label="Miss tol. pp" htmlFor="cmp-miss">
              <input id="cmp-miss" type="number" min={0} max={100} step={0.5} className={inputCls} value={draft.miss_rate_tolerance * 100} onChange={(e) => setDraft({ ...draft, miss_rate_tolerance: Number(e.target.value) / 100 })} />
            </Field>
            <button type="submit" className={btn.primary} disabled={!ready}>
              Re-score
            </button>
            <p className="text-[12.5px] text-faint md:col-span-3 xl:col-span-7">
              An A/A repeat of the baseline calibrates every threshold to twice the noise measured between two identical runs.
            </p>
          </form>
        )}
      </Panel>

      {!ready ? (
        <Empty title="Pick a baseline and a candidate">
          Both runs should come from the same target and configuration. Add an A/A repeat of the baseline to raise each threshold
          to twice the noise measured between identical runs.
        </Empty>
      ) : ev.error ? (
        <ErrorNote error={ev.error} retry={ev.reload} what="the comparison" />
      ) : !ev.data ? (
        <Skeleton className="h-96" label="Running the block bootstrap" />
      ) : (
        <CompareResult ev={ev.data} params={params} runs={runs.data ?? []} stale={ev.loading} />
      )}
    </div>
  );
}

function RunSelect({
  id,
  label,
  runs,
  value,
  onChange,
  optional,
  hint,
}: {
  id: string;
  label: string;
  runs: RunMeta[];
  value: string | null;
  onChange: (v: string | null) => void;
  optional?: boolean;
  hint?: string;
}) {
  const genuine = runs.filter((r) => sourceInfo(r.source).genuine);
  const other = runs.filter((r) => !sourceInfo(r.source).genuine);
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <select id={id} className={inputCls} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{optional ? "None (fixed thresholds)" : "Choose a run"}</option>
        <optgroup label="Genuine QNX">
          {genuine.map((r) => (
            <option key={r.run_id} value={r.run_id}>
              {shortRun(r.run_id)} · agent {r.agent_version ?? "?"}
            </option>
          ))}
        </optgroup>
        {other.length > 0 && (
          <optgroup label="Not QNX (demo / simulator)">
            {other.map((r) => (
              <option key={r.run_id} value={r.run_id}>
                {shortRun(r.run_id)} · {sourceInfo(r.source).label}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </Field>
  );
}

function pctOf(v: number | undefined | null, base: number): number | null {
  if (v === undefined || v === null || !base) return null;
  return (v / base) * 100;
}

function CompareResult({ ev, params, runs, stale }: { ev: Evaluation; params: CompareParams; runs: RunMeta[]; stale: boolean }) {
  const v = verdictInfo(ev.verdict);
  const meta = (id: string) => runs.find((r) => r.run_id === id);
  const b = meta(ev.baseline_run_id);
  const c = meta(ev.candidate_run_id);
  const mixed = b && c && sourceInfo(b.source).genuine !== sourceInfo(c.source).genuine;
  const [spans, setSpans] = useState<{ b?: number; c?: number }>({});
  useEffect(() => setSpans({}), [ev.baseline_run_id, ev.candidate_run_id]);
  const onBase = useCallback((d: TimelineResponse) => setSpans((s) => ({ ...s, b: naturalSpan(d) })), []);
  const onCand = useCallback((d: TimelineResponse) => setSpans((s) => ({ ...s, c: naturalSpan(d) })), []);
  const sharedSpan = spans.b && spans.c ? Math.max(spans.b, spans.c) : undefined;
  const missDelta = ev.candidate_miss_rate - ev.baseline_miss_rate;
  const toneCls = v.tone === "bad" ? "text-late" : v.tone === "ok" ? "text-ontime" : v.tone === "info" ? "text-improve" : "text-unsure";

  return (
    <div className={cx("grid grid-cols-[minmax(0,1fr)] gap-4 transition-opacity", stale && "opacity-60")} aria-busy={stale}>
      <section aria-labelledby="cmp-verdict" className="grid-field rounded-md border border-rule bg-sheet">
        <div className="grid gap-5 px-5 py-5 lg:grid-cols-[auto_minmax(0,1fr)]">
          <div>
            <p className="tt-head">Verdict</p>
            <h2 id="cmp-verdict" className={cx("flex items-center gap-3 font-cond text-[48px] leading-none font-bold uppercase", toneCls)}>
              <span aria-hidden="true" className="text-[0.55em]">{v.glyph}</span>
              {v.word}
            </h2>
            <div className="mt-3 flex items-center gap-3">
              <span className="tt-head">Gate</span>
              <OutcomeMark code={ev.gate?.exit_code} size="md" />
              <span className="font-mono text-[13px] text-muted">exit {ev.gate?.exit_code}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {b && <SourceTag source={b.source} />}
              {c && c.source !== b?.source && <SourceTag source={c.source} />}
            </div>
          </div>
          <div className="min-w-0">
            <p className="tt-head">Chronos Intelligence summary</p>
            <p className="mt-1 max-w-3xl text-[15px] text-ink">{ev.intelligence?.summary}</p>
            {ev.reasons.length > 0 && (
              <ul className="mt-3 space-y-1 text-[13px] text-muted">
                {ev.reasons.map((r) => (
                  <li key={r} className="font-mono break-words">{r}</li>
                ))}
              </ul>
            )}
            {mixed && (
              <p role="alert" className="mt-3 text-[13px] text-unsure">
                <span aria-hidden="true">⊘ </span>One side is not QNX target data. This comparison demonstrates the pipeline only.
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-rule bg-ground/50 px-5 py-3">
          <a className={btn.secondary} href={urls.compareReport(params)} download>Report .md</a>
          <a className={btn.secondary} href={urls.compareJson(params)} download={`chronosrt-${shortRun(ev.baseline_run_id)}-vs-${shortRun(ev.candidate_run_id)}.json`}>Result .json</a>
          {ev.gate?.command && (
            <div className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-rule bg-ground px-2">
              <code className="min-w-0 flex-1 truncate py-2 font-mono text-[12px] text-muted" title={ev.gate.command}>{ev.gate.command}</code>
              <CopyButton text={ev.gate.command} label="Copy CLI" />
            </div>
          )}
        </div>
      </section>

      <Panel eyebrow="Timetable" title="Metric by metric" bodyClassName="p-0" tour="compare-table">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-[14px]">
            <caption className="sr-only">
              Median and tail changes with 95% block-bootstrap confidence intervals and the threshold each must exceed.
            </caption>
            <thead className="bg-sheet-2">
              <tr>
                <th scope="col" className="tt-head px-4 py-2 text-left">Metric</th>
                <th scope="col" className="tt-head px-3 py-2 text-left">Stat</th>
                <th scope="col" className="tt-head px-3 py-2 text-right">Baseline</th>
                <th scope="col" className="tt-head px-3 py-2 text-right">Candidate</th>
                <th scope="col" className="tt-head px-3 py-2 text-right">Change</th>
                <th scope="col" className="tt-head px-3 py-2 text-left">95% CI against threshold band</th>
                <th scope="col" className="tt-head px-3 py-2 text-right">Threshold</th>
                <th scope="col" className="tt-head px-4 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody>
              {ev.metrics.map((m) => {
                const label = METRIC_LABEL[m.metric] ?? m.metric;
                const rows = [
                  {
                    stat: "p50",
                    base: m.baseline_p50,
                    cand: m.candidate_p50,
                    pct: m.p50_delta_pct ?? null,
                    lo: pctOf(m.p50_ci_low, m.baseline_p50),
                    hi: pctOf(m.p50_ci_high, m.baseline_p50),
                    thr: m.p50_threshold_pct ?? params.threshold_pct ?? 10,
                    verdict: m.p50_verdict ?? "NO_CHANGE",
                  },
                  {
                    stat: `p${m.percentile}`,
                    base: m.baseline,
                    cand: m.candidate,
                    pct: m.delta_pct,
                    lo: pctOf(m.ci_low, m.baseline),
                    hi: pctOf(m.ci_high, m.baseline),
                    thr: m.tail_threshold_pct ?? params.threshold_pct ?? 10,
                    verdict: m.tail_verdict ?? m.verdict,
                  },
                ];
                return rows.map((r, i) => (
                  <tr key={`${m.metric}${r.stat}`} className={cx("border-t", i === 0 ? "border-rule-strong" : "border-rule/60")}>
                    {i === 0 && (
                      <th scope="rowgroup" rowSpan={2} className="px-4 py-2 text-left align-top font-cond text-[15px] font-semibold">
                        {label}
                      </th>
                    )}
                    <td className="px-3 py-2 font-cond font-semibold text-muted">{r.stat}</td>
                    <td className="px-3 py-2 text-right">{fmtNs(r.base)}</td>
                    <td className="px-3 py-2 text-right">{fmtNs(r.cand)}</td>
                    <td className={cx("px-3 py-2 text-right font-cond text-[16px] font-bold", r.verdict === "REGRESSION" ? "text-late" : r.verdict === "IMPROVEMENT" ? "text-improve" : "text-ink")}>
                      {fmtSignedPct(r.pct)}
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-3">
                        <div className="w-40 shrink-0">
                          <DeltaCI label={`${label} ${r.stat}`} deltaPct={r.pct} ciLowPct={r.lo} ciHighPct={r.hi} thresholdPct={r.thr} />
                        </div>
                        <span className="text-[12px] whitespace-nowrap text-faint">
                          {fmtSignedPct(r.lo)} … {fmtSignedPct(r.hi)}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right text-muted">±{r.thr.toFixed(1)}%</td>
                    <td className="px-4 py-2"><VerdictMark verdict={r.verdict} /></td>
                  </tr>
                ));
              })}
              <tr className="border-t border-rule-strong">
                <th scope="row" className="px-4 py-2 text-left font-cond text-[15px] font-semibold">Deadline misses</th>
                <td className="px-3 py-2 font-cond font-semibold text-muted">rate</td>
                <td className="px-3 py-2 text-right">{fmtPct(ev.baseline_miss_rate)}</td>
                <td className="px-3 py-2 text-right">{fmtPct(ev.candidate_miss_rate)}</td>
                <td className={cx("px-3 py-2 text-right font-cond text-[16px] font-bold", ev.miss_verdict === "REGRESSION" ? "text-late" : "text-ink")}>{fmtPp(missDelta)}</td>
                <td className="px-3 py-2 text-[12px] text-faint">
                  {ev.miss_ci_low !== undefined && ev.miss_ci_high !== undefined ? `CI ${fmtPp(ev.miss_ci_low)} … ${fmtPp(ev.miss_ci_high)}; must exclude zero` : "–"}
                </td>
                <td className="px-3 py-2 text-right text-muted">{ev.miss_tolerance !== undefined ? `${(ev.miss_tolerance * 100).toFixed(2)} pp` : "–"}</td>
                <td className="px-4 py-2"><VerdictMark verdict={ev.miss_verdict} /></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="border-t border-rule px-4 py-2.5 text-[12.5px] text-faint">
          Circular block bootstrap, {ev.block_length ? `block length ${ev.block_length.baseline} / ${ev.block_length.candidate}` : "auto block length"}, one shared resample for every metric.
          A metric regresses only when its CI lies wholly above zero and the change exceeds the threshold.
          {ev.noise?.calibrated
            ? ` Thresholds raised to ${ev.noise.factor ?? 2}× the A/A change measured between ${shortRun(ev.noise.source?.split(" vs ")[0])} and ${shortRun(ev.noise.repeat_run_id)}.`
            : " No A/A repeat supplied: fixed thresholds, which may flag platform noise as change."}
        </p>
      </Panel>

      {ev.warnings.length > 0 && (
        <Panel title="Before you trust this" eyebrow="Warnings">
          <ul className="space-y-1 text-[14px] text-caution">
            {ev.warnings.map((w) => (
              <li key={w}><span aria-hidden="true">◐ </span>{w}</li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel eyebrow="Chronos Intelligence" title="Why it changed" tour="findings">
        <Findings findings={ev.intelligence?.findings ?? []} engine={ev.intelligence?.engine} />
      </Panel>

      <Panel eyebrow="Same time scale" title="Train graphs, worst window of each run">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          {[ev.baseline_run_id, ev.candidate_run_id].map((id, i) => (
            <div key={id}>
              <p className="mb-1.5 flex flex-wrap items-center gap-2 font-cond text-[15px] font-semibold">
                <span className="tt-head">{i === 0 ? "Baseline" : "Candidate"}</span> {shortRun(id)}
              </p>
              <TrainGraph runId={id} height={200} spanNs={sharedSpan} onData={i === 0 ? onBase : onCand} />
            </div>
          ))}
        </div>
        <p className="mt-3 text-[12.5px] text-faint">
          Both graphs share one time axis{sharedSpan ? ` (${fmtNs(sharedSpan)})` : ""}, so a longer lean means a later train.
        </p>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Panel title="Baseline evidence">
          <EvidenceChain integrity={ev.integrity?.baseline} />
        </Panel>
        <Panel title="Candidate evidence">
          <EvidenceChain integrity={ev.integrity?.candidate} />
        </Panel>
      </div>
    </div>
  );
}
