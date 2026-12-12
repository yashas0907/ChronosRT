import { api } from "../api";
import { CheckTable, EvidenceChain, Findings } from "../components/Evidence";
import { Empty, ErrorNote, Field, IntegrityMark, KeyValues, Mono, Panel, Skeleton, SourceTag, cx, inputCls } from "../components/ui";
import { fmtWhen, shortRun, sourceInfo } from "../format";
import { useAsync } from "../hooks";
import { href } from "../router";

const PROV_ROWS: [string, string][] = [
  ["target_uname", "Target uname"],
  ["vm_platform", "VM platform"],
  ["target_ip", "Captured from"],
  ["host_utc", "Captured at"],
  ["agent_version", "Agent version"],
  ["agent_build_commit", "Agent build commit"],
  ["chronosrt_commit", "Host repo commit"],
  ["local_binary_sha256", "Local binary SHA256"],
  ["target_binary_sha256", "Target binary SHA256"],
  ["jsonl_sha256", "Telemetry SHA256"],
  ["agent_exit", "Agent exit code"],
];

export function Intelligence({ runId, onSelect }: { runId: string | null; onSelect: (id: string) => void }) {
  const runs = useAsync((s) => api.listRuns(s), []);
  const chosen = runId ?? runs.data?.find((r) => sourceInfo(r.source).genuine)?.run_id ?? runs.data?.[0]?.run_id ?? null;
  const ins = useAsync((s) => api.insights(chosen!, s), [chosen], !chosen);

  if (runs.error) return <ErrorNote error={runs.error} retry={runs.reload} what="runs" />;
  if (!runs.data) return <Skeleton className="h-96" />;
  if (!runs.data.length) return <Empty title="No runs to verify">Ingest a run with its .provenance.txt sidecar to see its evidence chain.</Empty>;
  const meta = runs.data.find((r) => r.run_id === chosen);
  const prov = ins.data?.integrity.provenance ?? null;
  const binMatch = prov?.local_binary_sha256 && prov.local_binary_sha256 === prov.target_binary_sha256;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="grid min-w-0 content-start gap-4">
        <Panel
          eyebrow="Provenance and integrity"
          title="Evidence chain"
          grid
          actions={
            <div className="w-72 max-w-full">
              <Field label="Run" htmlFor="intel-run">
                <select id="intel-run" className={inputCls} value={chosen ?? ""} onChange={(e) => onSelect(e.target.value)}>
                  {runs.data.map((r) => (
                    <option key={r.run_id} value={r.run_id}>
                      {shortRun(r.run_id)} · {sourceInfo(r.source).genuine ? "QNX" : "not QNX"}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          }
        >
          {meta && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="font-cond text-[22px] font-bold">{shortRun(meta.run_id)}</span>
              <SourceTag source={meta.source} />
              <IntegrityMark status={meta.integrity_status} />
            </div>
          )}
          {ins.error ? <ErrorNote error={ins.error} retry={ins.reload} what="integrity" /> : !ins.data ? <Skeleton className="h-10" /> : (
            <>
              <EvidenceChain integrity={ins.data.integrity} />
              <p className="mt-3 max-w-3xl text-[14px] text-muted">
                Each link is a check the backend re-ran just now: the telemetry is re-hashed and compared with the hash taken at
                capture, the agent binary hashed on the QNX target is compared with the local build, and the target's uname
                is matched against the telemetry header.
              </p>
            </>
          )}
        </Panel>

        {ins.data && (
          <Panel title="Checks" bodyClassName="p-0 px-4">
            <CheckTable checks={ins.data.integrity.checks} />
          </Panel>
        )}

        {ins.data && (
          <Panel eyebrow="Chronos Intelligence" title="Findings for this run">
            <Findings findings={ins.data.findings} engine={ins.data.engine} />
          </Panel>
        )}
      </div>

      <aside className="grid min-w-0 content-start gap-4" aria-label="Target and provenance record">
        <Panel title="Target identity">
          {meta ? (
            <KeyValues
              rows={[
                ["OS", `${meta.platform.os ?? "?"} ${meta.platform.release ?? ""}`],
                ["Build", meta.platform.version ?? "–"],
                ["Machine", `${meta.platform.machine ?? "?"} · ${meta.platform.cpu_count ?? "?"} CPU`],
                ["Host", meta.platform.hostname ?? "–"],
                ["Clock", meta.platform.cycles_per_sec ? `${meta.platform.cycles_per_sec.toLocaleString()} cycles/s` : "–"],
                ["Environment", meta.platform.environment ?? meta.environment],
              ]}
            />
          ) : <Skeleton className="h-32" />}
        </Panel>
        <Panel title="Provenance record">
          {!ins.data ? <Skeleton className="h-40" /> : !prov ? (
            <p className="text-[14px] text-muted">No .provenance.txt sidecar was ingested with this run{sourceInfo(meta?.source).genuine ? "." : "; none is expected for non-target data."}</p>
          ) : (
            <>
              <dl className="space-y-2 text-[13px]">
                {PROV_ROWS.filter(([k]) => prov[k]).map(([k, label]) => (
                  <div key={k}>
                    <dt className="tt-head">{label}</dt>
                    <dd>{k.endsWith("sha256") || k === "vm_platform" ? <Mono className="text-ink">{prov[k]}</Mono> : k === "host_utc" ? fmtWhen(prov[k]) : prov[k]}</dd>
                  </div>
                ))}
              </dl>
              {prov.local_binary_sha256 && (
                <p className={cx("mt-3 font-cond text-[14px] font-semibold", binMatch ? "text-ontime" : "text-late")}>
                  <span aria-hidden="true">{binMatch ? "● " : "■ "}</span>
                  {binMatch ? "The binary that ran on the target is the binary built here." : "Target binary differs from the local build."}
                </p>
              )}
            </>
          )}
        </Panel>
        <Panel title="All runs" bodyClassName="p-0">
          <ul className="max-h-80 divide-y divide-rule overflow-auto text-[13px]">
            {runs.data.map((r) => (
              <li key={r.run_id} className={cx("flex items-center justify-between gap-2 px-4 py-1.5", r.run_id === chosen && "bg-signal/10")}>
                <a href={href("intelligence", { run: r.run_id })} className="min-w-0 truncate">{shortRun(r.run_id)}</a>
                <IntegrityMark status={r.integrity_status} />
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
    </div>
  );
}
