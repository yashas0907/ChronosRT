import { useState, type FormEvent } from "react";
import { api } from "../api";
import { CopyButton, Empty, ErrorNote, Field, OutcomeMark, Panel, Skeleton, VerdictMark, btn, cx, inputCls } from "../components/ui";
import { fmtWhen, shortRun, sourceInfo } from "../format";
import { useAsync } from "../hooks";
import { href } from "../router";
import type { GateRecord } from "../types";

const ACTIONS_YAML = `# .github/workflows/deadline-gate.yml (excerpt)
- name: Deadline regression gate
  run: |
    chronos gate runs/baseline.jsonl runs/candidate.jsonl \\
      --aa runs/baseline-repeat.jsonl \\
      --report gate.md --junit junit.xml
  # exit 0 PASS · 1 REGRESSION · 3 INCONCLUSIVE · 2 input error
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: chronos-gate
    path: |
      gate.md
      junit.xml`;

export function Gate({ gateId, onSelect }: { gateId: number | null; onSelect: (id: number) => void }) {
  const gates = useAsync((s) => api.gates(s), []);
  const runs = useAsync((s) => api.listRuns(s), []);
  const current = gateId ?? gates.data?.find((g) => g.genuine)?.id ?? gates.data?.[0]?.id ?? null;
  const detail = useAsync((s) => api.gate(current!, s), [current], current === null);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid min-w-0 content-start gap-4">
        <Panel eyebrow="Newest first" title="Gate history" bodyClassName="p-0">
          {gates.error ? <div className="p-4"><ErrorNote error={gates.error} retry={gates.reload} what="gate history" /></div> : !gates.data ? <div className="p-4"><Skeleton className="h-48" /></div> : gates.data.length === 0 ? (
            <div className="p-4"><Empty title="No gate runs recorded">Run one with the form on this page or with <code className="font-mono">chronos gate … --record</code>.</Empty></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-[14px]">
                <caption className="sr-only">Recorded gate outcomes, newest first</caption>
                <thead className="bg-sheet-2">
                  <tr>
                    {["#", "When", "Baseline → candidate", "Verdict", "Outcome", "Evidence"].map((h) => (
                      <th key={h} scope="col" className="tt-head px-3 py-2 text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {gates.data.map((g) => (
                    <tr key={g.id} className={cx("border-t border-rule", g.id === current ? "bg-signal/10" : "hover:bg-sheet-2", !g.genuine && "hatched")}>
                      <td className="px-3 py-2">
                        <button type="button" className={cx("inline-flex min-h-6 min-w-8 items-center font-cond font-semibold hover:underline", g.id === current ? "text-signal" : "text-ink")} aria-current={g.id === current ? "true" : undefined} onClick={() => onSelect(g.id)}>
                          #{g.id}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-[13px] whitespace-nowrap text-muted">{fmtWhen(g.created_utc)}</td>
                      <td className="px-3 py-2"><span className="whitespace-nowrap">{shortRun(g.baseline)}</span> <span aria-hidden="true" className="text-faint">→</span><span className="sr-only">to</span> <span className="whitespace-nowrap">{shortRun(g.candidate)}</span></td>
                      <td className="px-3 py-2"><VerdictMark verdict={g.verdict} /></td>
                      <td className="px-3 py-2"><OutcomeMark code={g.exit_code} /> <span className="font-mono text-[12px] text-faint">exit {g.exit_code}</span></td>
                      <td className="px-3 py-2 text-[13px]">{g.genuine ? <span className="text-ink">◉ QNX</span> : <span className="text-unsure">⊘ not QNX</span>} <span className="text-faint">· {g.source}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {current !== null && (
          <Panel eyebrow={`Gate #${current}`} title="Gate record" tour="gate-record">
            {detail.error ? <ErrorNote error={detail.error} retry={detail.reload} what="the gate" /> : !detail.data ? <Skeleton className="h-40" /> : <GateDetail g={detail.data} />}
          </Panel>
        )}
      </div>

      <aside className="grid min-w-0 content-start gap-4" aria-label="Run a gate and wire it into CI">
        <Panel title="Run a gate now">
          {runs.data ? <RunGateForm runs={runs.data.map((r) => ({ id: r.run_id, genuine: sourceInfo(r.source).genuine }))} onDone={(g) => { gates.reload(); onSelect(g.id); }} /> : runs.error ? <ErrorNote error={runs.error} retry={runs.reload} what="runs" /> : <Skeleton className="h-40" />}
        </Panel>
        <Panel title="Exit codes">
          <dl className="space-y-2 text-[14px]">
            {[0, 1, 3, 2].map((c) => (
              <div key={c} className="flex items-start gap-3">
                <dt className="w-24 shrink-0"><OutcomeMark code={c} /></dt>
                <dd className="text-muted">
                  <span className="font-mono text-ink">{c}</span>{" "}
                  {c === 0 ? "No metric regressed beyond its threshold." : c === 1 ? "A metric regressed: CI excludes zero and the change exceeds the threshold." : c === 3 ? "Too little data to decide; the pipeline should not merge silently." : "Bad input: unreadable telemetry or unknown run."}
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel title="Wire it into CI" actions={<CopyButton text={ACTIONS_YAML} label="Copy YAML" />}>
          <pre className="overflow-x-auto rounded-md bg-ground p-3 font-mono text-[12px] leading-relaxed text-muted">{ACTIONS_YAML}</pre>
          <p className="mt-2 text-[12.5px] text-faint">
            <code className="font-mono">--junit</code> writes one testcase per metric, so any CI that reads JUnit shows which deadline metric failed.
          </p>
        </Panel>
      </aside>
    </div>
  );
}

function GateDetail({ g }: { g: GateRecord }) {
  const ev = g.result;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <VerdictMark verdict={g.verdict} size="lg" />
        <OutcomeMark code={g.exit_code} size="lg" />
        <span className="font-mono text-[13px] text-muted">exit {g.exit_code}</span>
        {!g.genuine && <span className="text-[13px] text-unsure">⊘ Demo data: not QNX evidence</span>}
      </div>
      <p className="max-w-3xl text-[15px]">{g.summary}</p>
      {ev?.gate?.command && (
        <div className="flex items-center gap-1 rounded-md border border-rule bg-ground px-2">
          <code className="min-w-0 flex-1 overflow-x-auto py-2 font-mono text-[12px] whitespace-nowrap text-muted">{ev.gate.command}</code>
          <CopyButton text={ev.gate.command} label="Copy" />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <a className={btn.secondary} href={href("compare", { b: g.baseline, c: g.candidate, aa: ev?.noise?.repeat_run_id ?? null })}>Open full comparison</a>
        <a className={btn.ghost} href={href("reports", { b: g.baseline, c: g.candidate, aa: ev?.noise?.repeat_run_id ?? null })}>Report</a>
      </div>
    </div>
  );
}

function RunGateForm({ runs, onDone }: { runs: { id: string; genuine: boolean }[]; onDone: (g: GateRecord) => void }) {
  const [b, setB] = useState("");
  const [c, setC] = useState("");
  const [aa, setAa] = useState("");
  const [thr, setThr] = useState(10);
  const [state, setState] = useState<{ busy: boolean; error: string | null; last: GateRecord | null }>({ busy: false, error: null, last: null });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!b || !c) {
      setState((s) => ({ ...s, error: "Choose both a baseline and a candidate." }));
      return;
    }
    setState({ busy: true, error: null, last: null });
    try {
      const g = await api.runGate({ baseline: b, candidate: c, aa: aa || null, threshold_pct: thr });
      setState({ busy: false, error: null, last: g });
      onDone(g);
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : String(err), last: null });
    }
  };
  const opts = (
    <>
      <optgroup label="Genuine QNX">
        {runs.filter((r) => r.genuine).map((r) => <option key={r.id} value={r.id}>{shortRun(r.id)}</option>)}
      </optgroup>
      <optgroup label="Not QNX">
        {runs.filter((r) => !r.genuine).map((r) => <option key={r.id} value={r.id}>{shortRun(r.id)}</option>)}
      </optgroup>
    </>
  );
  return (
    <form onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-3" noValidate>
      <Field label="Baseline" htmlFor="g-b"><select id="g-b" required className={inputCls} value={b} onChange={(e) => setB(e.target.value)}><option value="">Choose a run</option>{opts}</select></Field>
      <Field label="Candidate" htmlFor="g-c"><select id="g-c" required className={inputCls} value={c} onChange={(e) => setC(e.target.value)}><option value="">Choose a run</option>{opts}</select></Field>
      <Field label="A/A repeat (optional)" htmlFor="g-aa"><select id="g-aa" className={inputCls} value={aa} onChange={(e) => setAa(e.target.value)}><option value="">None</option>{opts}</select></Field>
      <Field label="Threshold %" htmlFor="g-thr"><input id="g-thr" type="number" min={0} step={0.5} className={inputCls} value={thr} onChange={(e) => setThr(Number(e.target.value))} /></Field>
      <button type="submit" className={btn.primary} disabled={state.busy}>{state.busy ? "Gating…" : "Run gate and record"}</button>
      <p aria-live="polite" className={cx("text-[13px]", state.error ? "text-late" : "text-muted")}>
        {state.error ?? (state.last ? `Recorded gate #${state.last.id}: exit ${state.last.exit_code}.` : "")}
      </p>
    </form>
  );
}
