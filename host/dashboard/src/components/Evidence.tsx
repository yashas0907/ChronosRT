import type { Check, Finding, FindingKind, Integrity } from "../types";
import { fmtNs } from "../format";
import { Empty, Mono, cx } from "./ui";

const CHECK_LABEL: Record<string, string> = {
  source: "Source",
  "build commit": "Build commit",
  "provenance record": "Provenance",
  "telemetry hash": "Telemetry SHA256",
  "agent exit": "Agent exit",
  "target identity": "Target identity",
  "binary identity": "Binary identity",
};

function checkMark(status: string): { glyph: string; cls: string; word: string } {
  switch (status) {
    case "pass":
    case "ok":
      return { glyph: "●", cls: "text-ontime border-ontime/40", word: "pass" };
    case "warn":
      return { glyph: "◐", cls: "text-caution border-caution/45", word: "warning" };
    case "fail":
      return { glyph: "■", cls: "text-late border-late/55", word: "failed" };
    default:
      return { glyph: "○", cls: "text-muted border-rule-strong", word: "not applicable" };
  }
}

/** The evidence chain as a row of linked chips: each link is a check the backend actually ran. */
export function EvidenceChain({ integrity, compact = false }: { integrity: Integrity | null | undefined; compact?: boolean }) {
  if (!integrity) return <p className="text-[14px] text-muted">No integrity record for this run.</p>;
  return (
    <ol className="flex flex-wrap items-center gap-y-2" aria-label="Evidence chain">
      {integrity.checks.map((c, i) => {
        const m = checkMark(c.status);
        return (
          <li key={c.check} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className="mx-1 h-px w-3 bg-rule-strong" />}
            <span
              title={c.detail}
              className={cx("inline-flex items-center gap-1.5 rounded-sm border bg-ground px-2 py-1 font-cond font-semibold", compact ? "text-[12px]" : "text-[13px]", m.cls)}
            >
              <span aria-hidden="true">{m.glyph}</span>
              <span className="text-ink">{CHECK_LABEL[c.check] ?? c.check}</span>
              <span className="sr-only">: {m.word}. {c.detail}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function CheckTable({ checks }: { checks: Check[] }) {
  return (
    <table className="w-full text-[14px]">
      <caption className="sr-only">Integrity checks</caption>
      <thead>
        <tr className="border-b border-rule">
          <th scope="col" className="tt-head py-2 pr-4 text-left">Check</th>
          <th scope="col" className="tt-head py-2 pr-4 text-left">Result</th>
          <th scope="col" className="tt-head py-2 text-left">Detail</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => {
          const m = checkMark(c.status);
          return (
            <tr key={c.check} className="border-b border-rule/70 align-top">
              <th scope="row" className="py-2 pr-4 text-left font-cond font-semibold whitespace-nowrap">{CHECK_LABEL[c.check] ?? c.check}</th>
              <td className={cx("py-2 pr-4 font-cond font-semibold whitespace-nowrap", m.cls.split(" ")[0])}>
                <span aria-hidden="true">{m.glyph} </span>
                {m.word}
              </td>
              <td className="py-2 break-words text-muted">{c.detail}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const KIND: Record<FindingKind, { title: string; blurb: string; glyph: string; cls: string }> = {
  fact: { title: "Measured facts", blurb: "Computed directly from recorded samples.", glyph: "■", cls: "text-ink" },
  hypothesis: { title: "Hypotheses", blurb: "Plausible explanations. Not proven by this data.", glyph: "◇", cls: "text-unsure" },
  "data-quality": { title: "Data quality", blurb: "What limits how far these numbers can be trusted.", glyph: "◐", cls: "text-caution" },
  recommendation: { title: "Next measurements", blurb: "Runs that would confirm or refute the hypotheses.", glyph: "→", cls: "text-improve" },
};

const ORDER: FindingKind[] = ["fact", "hypothesis", "data-quality", "recommendation"];

function fmtEvidence(k: string, v: unknown): string {
  if (typeof v === "number") {
    if (k.endsWith("_ns")) return fmtNs(v);
    if (k.includes("share") || k.includes("fraction") || k.endsWith("rate")) return `${(v * 100).toFixed(1)}%`;
    if (k.endsWith("_pct")) return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
    return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(3);
  }
  if (Array.isArray(v)) return v.map((x) => (typeof x === "number" ? (Math.abs(x) > 1000 ? fmtNs(x) : x.toFixed(2)) : String(x))).join(" … ");
  if (v === null) return "–";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function sevGlyph(sev: string) {
  if (sev === "critical") return <span className="text-late" aria-label="critical">▲</span>;
  if (sev === "warn") return <span className="text-caution" aria-label="warning">◐</span>;
  return <span className="text-faint" aria-label="information">●</span>;
}

/** Chronos Intelligence findings, separated by kind so a hypothesis never reads as a measured fact. */
export function Findings({ findings, engine, columns = 2 }: { findings: Finding[]; engine?: string; columns?: 1 | 2 }) {
  if (!findings.length) return <Empty title="No findings">The deterministic engine had nothing to report for this data.</Empty>;
  return (
    <div>
      <div className={cx("grid grid-cols-[minmax(0,1fr)] gap-4", columns === 2 && "lg:grid-cols-2")}>
        {ORDER.map((kind) => {
          const list = findings.filter((f) => f.kind === kind);
          if (!list.length) return null;
          const k = KIND[kind];
          return (
            <section key={kind} aria-label={k.title} className={cx("rounded-md border border-rule bg-ground/60 p-3", kind === "hypothesis" && "border-dashed border-unsure/50")}>
              <h3 className={cx("font-cond text-[15px] font-semibold", k.cls)}>
                <span aria-hidden="true">{k.glyph} </span>
                {k.title}
                <span className="ml-2 text-[13px] font-medium text-faint">{list.length}</span>
              </h3>
              <p className="mb-2 text-[12.5px] text-faint">{k.blurb}</p>
              <ul className="space-y-2.5">
                {list.map((f) => {
                  const ev = Object.entries(f.evidence ?? {});
                  return (
                    <li key={f.id} className="text-[14px]">
                      <p className="font-semibold text-ink">
                        {sevGlyph(f.severity)} {f.title}
                      </p>
                      <p className="mt-0.5 text-muted">{f.detail}</p>
                      {ev.length > 0 && (
                        <details className="mt-1 text-[12.5px]">
                          <summary className="cursor-pointer text-faint hover:text-ink">Evidence</summary>
                          <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                            {ev.map(([key, v]) => (
                              <div key={key} className="contents">
                                <dt className="text-faint">{key}</dt>
                                <dd className="text-ink num break-words">{fmtEvidence(key, v)}</dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {engine && (
        <p className="mt-3 text-[12px] text-faint">
          Engine: <Mono>{engine}</Mono>. Deterministic rules only; no AI service is called and no data leaves this machine.
        </p>
      )}
    </div>
  );
}
