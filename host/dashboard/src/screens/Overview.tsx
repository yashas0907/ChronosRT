import { api } from "../api";
import { TrendChart } from "../components/Charts";
import { EvidenceChain } from "../components/Evidence";
import { TrainGraph } from "../components/TrainGraph";
import { Empty, ErrorNote, Figure, OutcomeMark, Panel, Skeleton, SourceTag, VerdictMark, btn, cx } from "../components/ui";
import { METRIC_LABEL, fmtNs, fmtPct, fmtPp, fmtSignedPct, fmtWhen, integrityInfo, shortRun, verdictInfo } from "../format";
import { useAsync } from "../hooks";
import { href } from "../router";
import type { Evaluation, MetricResult, Overview as OverviewData } from "../types";

/** The figure a judge should read first: the largest significant p50 or tail move. */
export function headline(ev: Evaluation): { m: MetricResult; which: "p50" | "tail"; pct: number } | null {
  let best: { m: MetricResult; which: "p50" | "tail"; pct: number } | null = null;
  for (const m of ev.metrics) {
    const cands: ["p50" | "tail", number | null | undefined, string | undefined][] = [
      ["p50", m.p50_delta_pct, m.p50_verdict],
      ["tail", m.delta_pct, m.tail_verdict ?? m.verdict],
    ];
    for (const [which, pct, v] of cands) {
      if (pct === null || pct === undefined) continue;
      const wanted = ev.verdict === "REGRESSION" ? v === "REGRESSION" : true;
      if (wanted && (!best || Math.abs(pct) > Math.abs(best.pct))) best = { m, which, pct };
    }
  }
  return best;
}

export function Overview() {
  const ov = useAsync((s) => api.overview(s), []);
  if (ov.error) return <ErrorNote error={ov.error} retry={ov.reload} what="the overview" />;
  if (!ov.data) return <OverviewSkeleton />;
  const d = ov.data;
  if (d.runs_total === 0)
    return (
      <Empty title="No runs recorded yet" action={<a className={btn.primary} href={href("explorer")}>Upload a run</a>}>
        Seed the demo with <code className="font-mono">chronos demo</code>, or capture a run on the QNX target with{" "}
        <code className="font-mono">scripts/qnx-vm.ps1 suite</code>, then ingest it.
      </Empty>
    );
  return <OverviewBody d={d} />;
}

function OverviewSkeleton() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Skeleton className="h-48" label="Loading the latest verdict" />
      <Skeleton className="h-80" label="Loading the train graph" />
    </div>
  );
}

function OverviewBody({ d }: { d: OverviewData }) {
  const g = d.latest_genuine_gate;
  const gate = useAsync((s) => api.gate(g!.id, s), [g?.id], !g);
  const latest = d.latest;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid min-w-0 content-start gap-4">
        <VerdictBand gateId={g?.id ?? null} ev={gate.data?.result ?? null} loading={gate.loading} error={gate.error} createdUtc={g?.created_utc} />
        {latest ? (
          <Panel
            tour="train-graph"
            eyebrow="Signature view · recorded activations"
            title={
              <span className="flex flex-wrap items-center gap-2">
                Train graph · {shortRun(latest.run_id)} <SourceTag source={latest.source} />
              </span>
            }
            actions={
              <a className={btn.ghost} href={href("explorer", { run: latest.run_id })}>
                Open run <span aria-hidden="true">→</span>
              </a>
            }
          >
            <p className="mb-3 max-w-3xl text-[14px] text-muted">
              Each line is one activation exactly as the agent recorded it on the target: timer release, thread wake,
              work end. Upright lines ran on time. Lines that lean right ran late. The window opens on the worst response in the run.
            </p>
            <TrainGraph runId={latest.run_id} height={270} />
          </Panel>
        ) : null}
      </div>

      <aside className="grid min-w-0 content-start gap-4" aria-label="Fleet summary">
        <Panel eyebrow="Evidence on file" title="Runs" tour="kpis">
          <div className="grid grid-cols-2 gap-4">
            <Figure label="Genuine QNX" value={d.runs_genuine} size="lg" />
            <Figure label="Synthetic" value={d.runs_synthetic} size="lg" sub="Hatched; never mixed" />
          </div>
          <dl className="mt-4 space-y-1.5 text-[13px]">
            {(["verified", "verified-with-warnings", "failed"] as const).map((k) => {
              const i = integrityInfo(k);
              return (
                <div key={k} className="flex items-center justify-between gap-2">
                  <dt className={cx("font-cond font-semibold", i.tone === "ok" ? "text-ontime" : i.tone === "warn" ? "text-caution" : "text-late")}>
                    <span aria-hidden="true">{i.glyph} </span>
                    {i.word}
                  </dt>
                  <dd className="num">{d.integrity[k]}</dd>
                </div>
              );
            })}
          </dl>
          <p className="mt-2 text-[12px] text-faint">VM runs verify with a warning: VM timing supports relative comparison only.</p>
        </Panel>
        <Panel eyebrow="CI gate" title={`${d.gates_total} gate runs`}>
          <dl className="space-y-1.5 text-[13px]">
            {(["REGRESSION", "IMPROVEMENT", "NO_CHANGE", "INCONCLUSIVE"] as const).map((k) => (
              <div key={k} className="flex items-center justify-between">
                <dt><VerdictMark verdict={k} /></dt>
                <dd className="num">{d.gate_verdicts[k] ?? 0}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel eyebrow="Target" title={d.targets[0] ?? "No QNX target yet"}>
          <dl className="space-y-1 text-[13px]">
            <div className="flex justify-between gap-2"><dt className="text-muted">Agent versions</dt><dd className="num">{d.agent_versions.join(", ") || "–"}</dd></div>
            {latest && (
              <>
                <div className="flex justify-between gap-2"><dt className="text-muted">Latest build</dt><dd className="font-mono text-[12px]">{latest.build?.commit ?? "–"}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-muted">Engine</dt><dd>{latest.config.engine ?? "–"} · prio {latest.config.priority ?? "–"}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-muted">CPUs</dt><dd className="num">{latest.platform.cpu_count ?? "–"}</dd></div>
              </>
            )}
          </dl>
        </Panel>
        <Panel title="Trend">
          <TrendChart points={d.trend} onSelect={(id) => (window.location.hash = href("explorer", { run: id }))} />
        </Panel>
        <Panel title="Activity" bodyClassName="p-0">
          <ul className="divide-y divide-rule text-[13px]">
            {d.activity.slice(0, 8).map((a) => (
              <li key={`${a.kind}${a.ref}`} className="px-4 py-2">
                <a
                  className="block no-underline hover:underline"
                  href={a.kind === "gate" ? href("gate", { id: a.ref }) : href("explorer", { run: a.ref })}
                >
                  <span className="tt-head mr-1.5">{a.kind}</span>
                  <span className="text-ink">{a.kind === "gate" ? a.title.split(" → ").map(shortRun).join(" → ") : shortRun(a.title)}</span>
                </a>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-faint">
                  <span>{fmtWhen(a.at)}</span>
                  {a.kind === "gate" ? <VerdictMark verdict={a.status} /> : <span>{a.source}</span>}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

function VerdictBand({
  gateId,
  ev,
  loading,
  error,
  createdUtc,
}: {
  gateId: number | null;
  ev: Evaluation | null;
  loading: boolean;
  error: Error | null;
  createdUtc?: string;
}) {
  if (gateId === null)
    return (
      <Panel grid title="No genuine QNX gate yet">
        <p className="text-[14px] text-muted">
          Run <code className="font-mono">chronos gate BASELINE CANDIDATE --record</code> on two QNX runs to see a verdict here.
          Gates on synthetic data are listed under CI Gate but never headline this screen.
        </p>
      </Panel>
    );
  if (error) return <ErrorNote error={error} what="the latest gate" />;
  if (!ev || loading) return <Skeleton className="h-52" label="Loading the latest verdict" />;
  const v = verdictInfo(ev.verdict);
  const h = headline(ev);
  const exec = ev.metrics.find((m) => m.metric === "exec_ns");
  const missDelta = ev.candidate_miss_rate - ev.baseline_miss_rate;
  const toneCls = v.tone === "bad" ? "text-late" : v.tone === "ok" ? "text-ontime" : v.tone === "info" ? "text-improve" : "text-unsure";
  return (
    <section data-tour="verdict" aria-labelledby="verdict-title" className="grid-field overflow-hidden rounded-md border border-rule bg-sheet">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule px-5 pt-4 pb-3">
        <div className="min-w-0">
          <p className="tt-head">Latest genuine QNX gate · {fmtWhen(createdUtc)}</p>
          <p className="mt-0.5 font-cond text-[17px] font-semibold">
            {shortRun(ev.baseline_run_id)} <span aria-hidden="true" className="text-faint">→</span>
            <span className="sr-only"> to </span> {shortRun(ev.candidate_run_id)}
            {ev.noise?.calibrated && <span className="ml-2 text-[13px] font-medium text-muted">A/A-calibrated thresholds</span>}
          </p>
        </div>
      </div>
      <div className="grid gap-6 px-5 py-5 md:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <h2 id="verdict-title" className={cx("flex items-center gap-3 font-cond text-[52px] leading-none font-bold tracking-tight uppercase", toneCls)}>
            <span aria-hidden="true" className="text-[0.55em]">{v.glyph}</span>
            {v.word}
          </h2>
          <div className="mt-3 flex items-center gap-3 text-[14px]">
            <span className="tt-head">Gate</span>
            <OutcomeMark code={ev.gate?.exit_code} size="md" />
            <span className="font-mono text-[13px] text-muted">exit {ev.gate?.exit_code ?? "–"}</span>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-start gap-x-10 gap-y-5">
          {h && (
            <Figure
              size="xl"
              label={`${METRIC_LABEL[h.m.metric] ?? h.m.metric} ${h.which === "p50" ? "p50" : `p${h.m.percentile}`}`}
              value={fmtSignedPct(h.pct)}
              tone={h.pct > 0 && ev.verdict === "REGRESSION" ? "bad" : undefined}
              sub={`${fmtNs(h.which === "p50" ? h.m.baseline_p50 : h.m.baseline)} → ${fmtNs(h.which === "p50" ? h.m.candidate_p50 : h.m.candidate)}`}
            />
          )}
          {exec && (h?.m.metric !== "exec_ns" || h.which !== "tail") && (
            <Figure
              size="lg"
              label={`Execution p${exec.percentile}`}
              value={fmtSignedPct(exec.delta_pct)}
              tone={(exec.tail_verdict ?? exec.verdict) === "REGRESSION" ? "bad" : undefined}
              sub={`${fmtNs(exec.baseline)} → ${fmtNs(exec.candidate)}`}
            />
          )}
          <Figure
            size="lg"
            label="Miss rate"
            value={fmtPp(missDelta, 1)}
            sub={`${fmtPct(ev.baseline_miss_rate)} → ${fmtPct(ev.candidate_miss_rate)}`}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule bg-ground/50 px-5 py-3" data-tour="evidence">
        <EvidenceChain integrity={ev.integrity?.candidate} compact />
        <div className="flex gap-2">
          <a className={btn.secondary} href={href("compare", { b: ev.baseline_run_id, c: ev.candidate_run_id, aa: ev.noise?.repeat_run_id ?? null })}>
            Why? Open comparison
          </a>
          {gateId !== null && (
            <a className={btn.ghost} href={href("gate", { id: String(gateId) })}>
              Gate record
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
