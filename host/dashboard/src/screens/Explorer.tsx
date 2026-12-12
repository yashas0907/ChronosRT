import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { api, urls } from "../api";
import { Histogram, SeriesChart } from "../components/Charts";
import { EvidenceChain, Findings } from "../components/Evidence";
import { TrainGraph } from "../components/TrainGraph";
import {
  Empty,
  ErrorNote,
  Field,
  Figure,
  IntegrityMark,
  KeyValues,
  Mono,
  Panel,
  Skeleton,
  SourceTag,
  btn,
  cx,
  inputCls,
} from "../components/ui";
import { fmtNs, fmtPct, fmtWhen, shortRun, sourceInfo, splitNs } from "../format";
import { useAsync } from "../hooks";
import { href } from "../router";
import type { Metric, RunMeta } from "../types";

type SortKey = "created" | "label" | "samples" | "miss" | "exec50" | "resp99";
type SourceFilter = "all" | "genuine" | "synthetic";

const COLS: { key: SortKey; label: string; num?: boolean }[] = [
  { key: "label", label: "Run" },
  { key: "created", label: "Recorded" },
  { key: "samples", label: "Samples", num: true },
  { key: "miss", label: "Miss rate", num: true },
  { key: "exec50", label: "Exec p50", num: true },
  { key: "resp99", label: "Response p99", num: true },
];

function sortVal(r: RunMeta, k: SortKey): number | string {
  switch (k) {
    case "label":
      return shortRun(r.run_id).toLowerCase();
    case "created":
      return r.created_utc;
    case "samples":
      return r.summary.samples;
    case "miss":
      return r.summary.effective_miss_rate ?? r.summary.miss_rate;
    case "exec50":
      return r.summary.exec_ns.p50 ?? -1;
    case "resp99":
      return r.summary.response_ns.p99 ?? -1;
  }
}

export function Explorer({ runId, onSelect }: { runId: string | null; onSelect: (id: string | null) => void }) {
  const runs = useAsync((s) => api.listRuns(s), []);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "created", dir: -1 });

  const rows = useMemo(() => {
    const list = (runs.data ?? []).filter((r) => {
      const g = sourceInfo(r.source).genuine;
      if (filter === "genuine" && !g) return false;
      if (filter === "synthetic" && g) return false;
      const qq = query.trim().toLowerCase();
      return !qq || `${r.run_id} ${r.label} ${r.agent_version ?? ""} ${r.config.engine ?? ""}`.toLowerCase().includes(qq);
    });
    return [...list].sort((a, b) => {
      const va = sortVal(a, sort.key);
      const vb = sortVal(b, sort.key);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [runs.data, query, filter, sort]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Panel
        eyebrow="Timetable of every recorded run"
        title="Runs"
        actions={<UploadButton onUploaded={(m) => { runs.reload(); onSelect(m.run_id); }} />}
      >
        <div className="mb-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <Field label="Search runs" htmlFor="run-search">
            <input id="run-search" type="search" className={inputCls} placeholder="Label, run id, agent version, engine" value={query} onChange={(e) => setQuery(e.target.value)} />
          </Field>
          <fieldset className="flex flex-col gap-1">
            <legend className="tt-head mb-1">Source</legend>
            <div className="flex overflow-hidden rounded-md border border-rule-strong">
              {(["all", "genuine", "synthetic"] as const).map((f) => (
                <label key={f} className={cx("flex min-h-10 cursor-pointer items-center px-3 font-cond text-[14px] font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-signal has-[:focus-visible]:ring-inset", filter === f ? "bg-signal text-signal-ink" : "text-muted hover:text-ink")}>
                  <input type="radio" name="source-filter" value={f} checked={filter === f} onChange={() => setFilter(f)} className="sr-only" />
                  {f === "all" ? "All" : f === "genuine" ? "Genuine QNX" : "Not QNX"}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        {runs.error ? (
          <ErrorNote error={runs.error} retry={runs.reload} what="runs" />
        ) : !runs.data ? (
          <Skeleton className="h-64" label="Loading runs" />
        ) : rows.length === 0 ? (
          <Empty title={runs.data.length ? "No run matches" : "No runs yet"}>
            {runs.data.length ? "Clear the search or change the source filter." : "Upload a telemetry JSONL file, or run chronos demo."}
          </Empty>
        ) : (
          <div className="max-h-[420px] overflow-auto rounded-md border border-rule">
            <table className="w-full min-w-[760px] text-[14px]">
              <caption className="sr-only">Recorded runs, {rows.length} shown. Column headers sort the table.</caption>
              <thead className="sticky top-0 z-10 bg-sheet-2">
                <tr>
                  {COLS.map((c) => {
                    const active = sort.key === c.key;
                    return (
                      <th key={c.key} scope="col" aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={cx("px-3 py-2", c.num ? "text-right" : "text-left")}>
                        <button
                          type="button"
                          className={cx("tt-head inline-flex min-h-6 items-center gap-1 hover:text-ink", active && "text-ink")}
                          onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : c.num ? -1 : 1 }))}
                        >
                          {c.label}
                          <span aria-hidden="true">{active ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span>
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col" className="tt-head px-3 py-2 text-left">Source · integrity</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const on = r.run_id === runId;
                  const s = r.summary;
                  const miss = s.effective_miss_rate ?? s.miss_rate;
                  return (
                    <tr key={r.run_id} className={cx("border-t border-rule", on ? "bg-signal/10" : "hover:bg-sheet-2", !sourceInfo(r.source).genuine && "hatched")}>
                      <td className="px-3 py-2">
                        <button type="button" aria-current={on ? "true" : undefined} className={cx("text-left font-cond text-[15px] font-semibold hover:underline", on ? "text-signal" : "text-ink")} onClick={() => onSelect(r.run_id)}>
                          {shortRun(r.run_id)}
                        </button>
                        <div className="text-[12px] text-faint">
                          agent {r.agent_version ?? "?"} · {r.config.engine ?? s.engine} · {r.config.workload ?? s.workload}
                          {r.config.workload_param !== undefined ? ` ${r.config.workload_param}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[13px] whitespace-nowrap text-muted">{fmtWhen(r.created_utc)}</td>
                      <td className="px-3 py-2 text-right">{s.samples.toLocaleString()}</td>
                      <td className={cx("px-3 py-2 text-right", miss > 0 ? "text-late" : "text-ontime")}>{fmtPct(miss)}</td>
                      <td className="px-3 py-2 text-right">{fmtNs(s.exec_ns.p50)}</td>
                      <td className="px-3 py-2 text-right">{fmtNs(s.response_ns.p99)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col items-start gap-1">
                          <SourceTag source={r.source} />
                          <IntegrityMark status={r.integrity_status} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {runId ? <RunDetail runId={runId} /> : runs.data && runs.data.length > 0 ? (
        <Empty title="Select a run">Choose a run in the table to see its train graph, distributions and findings.</Empty>
      ) : null}
    </div>
  );
}

function UploadButton({ onUploaded }: { onUploaded: (m: RunMeta) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ busy: boolean; msg: string | null; error: boolean }>({ busy: false, msg: null, error: false });
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setState({ busy: true, msg: `Uploading ${f.name}…`, error: false });
    try {
      const m = await api.upload(await f.text());
      setState({ busy: false, msg: `Added ${shortRun(m.run_id)}`, error: false });
      onUploaded(m);
    } catch (err) {
      setState({ busy: false, msg: err instanceof Error ? err.message : String(err), error: true });
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span aria-live="polite" className={cx("text-[13px]", state.error ? "text-late" : "text-muted")}>{state.msg}</span>
      <input ref={input} type="file" accept=".jsonl,.ndjson,application/x-ndjson" className="sr-only" id="upload-run" onChange={onFile} />
      <button type="button" className={btn.secondary} disabled={state.busy} onClick={() => input.current?.click()}>
        Upload telemetry
      </button>
    </div>
  );
}

const DIST_METRICS: { id: Metric; label: string }[] = [
  { id: "response_ns", label: "Response" },
  { id: "latency_ns", label: "Wake latency" },
  { id: "exec_ns", label: "Execution" },
];

export function RunDetail({ runId }: { runId: string }) {
  const meta = useAsync((s) => api.run(runId, s), [runId]);
  const ins = useAsync((s) => api.insights(runId, s), [runId]);
  const [metric, setMetric] = useState<Metric>("response_ns");
  const hist = useAsync((s) => api.histogram(runId, metric, 48, s), [runId, metric]);
  const series = useAsync((s) => api.samples(runId, 1500, s), [runId]);

  if (meta.error) return <ErrorNote error={meta.error} retry={meta.reload} what={`run ${runId}`} />;
  if (!meta.data) return <Skeleton className="h-96" label="Loading run" />;
  const r = meta.data;
  const s = r.summary;
  const genuine = sourceInfo(r.source).genuine;
  const miss = s.effective_miss_rate ?? s.miss_rate;
  const p = (v: number | null) => splitNs(v);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" aria-live="polite">
      <section aria-labelledby="run-title" className={cx("rounded-md border bg-sheet", genuine ? "border-rule" : "hatched border-unsure/50")}>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule px-5 pt-4 pb-3">
          <div className="min-w-0">
            <p className="tt-head">Run · recorded {fmtWhen(r.created_utc)}</p>
            <h2 id="run-title" className="font-cond text-[26px] leading-tight font-bold">{shortRun(r.run_id)}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <SourceTag source={r.source} />
              <IntegrityMark status={r.integrity_status} />
              <Mono>{r.run_id}</Mono>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a className={btn.secondary} href={urls.runReport(r.run_id)} download>
              Report .md
            </a>
            <a className={btn.ghost} href={href("compare", { c: r.run_id })}>
              Compare <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
        {!genuine && (
          <p className="border-b border-rule bg-unsure/10 px-5 py-2 text-[13px] text-unsure">
            <span aria-hidden="true">⊘ </span>
            This run is not QNX target data. Its numbers demonstrate the pipeline only and are never pooled with QNX evidence.
          </p>
        )}
        <div className="grid-field grid grid-cols-2 gap-5 px-5 py-5 sm:grid-cols-3 lg:grid-cols-6">
          <Figure label="Samples" value={s.samples.toLocaleString()} sub={`${s.skipped_releases} skipped releases`} />
          <Figure label="Miss rate" value={fmtPct(miss, 1)} tone={miss > 0 ? "bad" : "ok"} sub={`${s.misses.toLocaleString()} late · longest run ${s.max_consecutive_misses}`} />
          <Figure label="Wake latency p99" value={p(s.latency_ns.p99).value} unit={p(s.latency_ns.p99).unit} sub={`p50 ${fmtNs(s.latency_ns.p50)}`} />
          <Figure label="Execution p99" value={p(s.exec_ns.p99).value} unit={p(s.exec_ns.p99).unit} sub={`p50 ${fmtNs(s.exec_ns.p50)}`} />
          <Figure label="Response p99" value={p(s.response_ns.p99).value} unit={p(s.response_ns.p99).unit} sub={`max ${fmtNs(s.response_ns.max)}`} />
          <Figure label="Period · deadline" value={p(s.period_ns).value} unit={p(s.period_ns).unit} sub={`deadline ${fmtNs(s.deadline_ns)} · jitter ${fmtNs(s.period.jitter_ns)}`} />
        </div>
      </section>

      <Panel eyebrow="Recorded activations" title="Train graph">
        <TrainGraph runId={r.run_id} height={260} />
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Panel
          title="Distribution"
          actions={
            <div role="radiogroup" aria-label="Distribution metric" className="flex overflow-hidden rounded-md border border-rule-strong">
              {DIST_METRICS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={metric === m.id}
                  onClick={() => setMetric(m.id)}
                  className={cx("min-h-9 px-2.5 font-cond text-[13px] font-semibold", metric === m.id ? "bg-signal text-signal-ink" : "text-muted hover:text-ink")}
                >
                  {m.label}
                </button>
              ))}
            </div>
          }
        >
          {hist.error ? <ErrorNote error={hist.error} retry={hist.reload} what="histogram" /> : hist.data ? (
            <Histogram title={`${DIST_METRICS.find((m) => m.id === metric)?.label} · ${s.samples.toLocaleString()} samples`} edges={hist.data.edges} counts={hist.data.counts} deadlineNs={metric === "exec_ns" ? undefined : hist.data.deadline_ns} />
          ) : <Skeleton className="h-44" />}
        </Panel>
        <Panel title="Response across the run">
          {series.error ? <ErrorNote error={series.error} retry={series.reload} what="series" /> : series.data ? (
            <>
              <SeriesChart title={`Every miss kept · stride ${series.data.stride}`} seq={series.data.seq} values={series.data.response_ns} miss={series.data.miss} deadlineNs={series.data.deadline_ns} />
            </>
          ) : <Skeleton className="h-44" />}
        </Panel>
      </div>

      <Panel eyebrow="Chronos Intelligence" title="What the data says">
        {ins.error ? <ErrorNote error={ins.error} retry={ins.reload} what="findings" /> : ins.data ? (
          <Findings findings={ins.data.findings} engine={ins.data.engine} />
        ) : <Skeleton className="h-40" />}
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Panel title="Evidence chain">
          {ins.data ? <EvidenceChain integrity={ins.data.integrity} /> : <Skeleton className="h-10" />}
          {ins.data?.integrity.provenance?.agent_command && (
            <div className="mt-3">
              <span className="tt-head">Agent command on target</span>
              <pre className="mt-1 overflow-x-auto rounded-md bg-ground p-2 font-mono text-[12px] text-muted">{ins.data.integrity.provenance.agent_command}</pre>
            </div>
          )}
        </Panel>
        <Panel title="Configuration">
          <KeyValues
            rows={[
              ["Target", `${r.platform.os ?? "?"} ${r.platform.release ?? ""} ${r.platform.machine ?? ""} · ${r.platform.environment ?? r.environment}`],
              ["Agent", `${r.agent_version ?? "?"}${r.build?.commit ? ` · ${r.build.commit}` : ""}${r.build?.compiler ? ` · gcc ${r.build.compiler}` : ""}`],
              ["Engine", `${r.config.engine ?? s.engine} · priority ${r.config.priority ?? "?"}${r.config.priority_applied === false ? " (not applied)" : ""}`],
              ["Workload", `${r.config.workload ?? s.workload} ${r.config.workload_param ?? ""}`],
              ["Iterations", `${r.config.iterations ?? s.samples} after ${r.config.warmup ?? 0} warm-up`],
              ["CPUs", `${r.platform.cpu_count ?? "?"} · ${r.platform.cycles_per_sec ? `${(r.platform.cycles_per_sec / 1e9).toFixed(2)} GHz cycle counter` : "cycle rate unknown"}`],
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}
