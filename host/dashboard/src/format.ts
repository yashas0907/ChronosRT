import type { Source, Verdict } from "./types";

/** Human-readable duration from nanoseconds. */
export function fmtNs(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(3)} s`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(3)} ms`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(2)} µs`;
  return `${Math.round(v)} ns`;
}

/** Split a duration into a display numeral and its unit, for large timetable figures. */
export function splitNs(v: number | null | undefined): { value: string; unit: string } {
  const s = fmtNs(v);
  const i = s.lastIndexOf(" ");
  return i < 0 ? { value: s, unit: "" } : { value: s.slice(0, i), unit: s.slice(i + 1) };
}

export function fmtPct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  return `${(v * 100).toFixed(digits)}%`;
}

export function fmtSignedPct(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

/** Signed difference of two fractions, in percentage points. */
export function fmtPp(fractionDelta: number | null | undefined, digits = 2): string {
  if (fractionDelta === null || fractionDelta === undefined || Number.isNaN(fractionDelta)) return "–";
  const v = fractionDelta * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)} pp`;
}

/** Drop the timestamp prefix from a run id: 20261206T160604Z-candidate-v4 -> candidate-v4. */
export function shortRun(id: string | null | undefined): string {
  if (!id) return "–";
  const m = /^\d{8}T\d{6}Z-(.+)$/.exec(id);
  return m ? m[1] : id;
}

export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export const METRIC_LABEL: Record<string, string> = {
  response_ns: "Response",
  exec_ns: "Execution",
  latency_ns: "Wake latency",
};

export type Tone = "ok" | "warn" | "bad" | "info" | "unsure" | "neutral";

/** Describe where a run's numbers come from, so non-QNX data is never mistaken for QNX data. */
export function provenance(os: string, environment: string): { label: string; tone: "ok" | "warn" | "bad" } {
  if (os === "QNX" && environment === "hw") return { label: "QNX · hardware", tone: "ok" };
  if (os === "QNX" && environment === "vm") return { label: "QNX · VM (relative only)", tone: "warn" };
  if (os === "QNX") return { label: `QNX · ${environment}`, tone: "warn" };
  return { label: `NOT QNX · ${environment}`, tone: "bad" };
}

export function sourceInfo(source: Source | string | null | undefined): { label: string; genuine: boolean; tone: Tone } {
  switch (source) {
    case "qnx-hw":
      return { label: "QNX hardware", genuine: true, tone: "ok" };
    case "qnx-vm":
      return { label: "QNX VM · relative only", genuine: true, tone: "warn" };
    case "posix-sim":
      return { label: "POSIX simulator · not QNX", genuine: false, tone: "bad" };
    case "synthetic":
      return { label: "Synthetic demo · not QNX", genuine: false, tone: "bad" };
    default:
      return { label: "Unknown source · not QNX", genuine: false, tone: "bad" };
  }
}

/** Verdict vocabulary. Every state carries a word and a glyph, never colour alone. */
export function verdictInfo(v: Verdict | string | null | undefined): { word: string; tone: Tone; glyph: string } {
  switch (v) {
    case "REGRESSION":
      return { word: "Regression", tone: "bad", glyph: "▲" };
    case "IMPROVEMENT":
      return { word: "Improvement", tone: "info", glyph: "▼" };
    case "NO_CHANGE":
      return { word: "No change", tone: "ok", glyph: "●" };
    case "INCONCLUSIVE":
      return { word: "Inconclusive", tone: "unsure", glyph: "◆" };
    default:
      return { word: v ? String(v) : "–", tone: "neutral", glyph: "○" };
  }
}

export function outcomeInfo(code: number | null | undefined): { word: string; tone: Tone; glyph: string } {
  switch (code) {
    case 0:
      return { word: "PASS", tone: "ok", glyph: "●" };
    case 1:
      return { word: "FAIL", tone: "bad", glyph: "▲" };
    case 3:
      return { word: "INCONCLUSIVE", tone: "unsure", glyph: "◆" };
    case 2:
      return { word: "INPUT ERROR", tone: "warn", glyph: "■" };
    default:
      return { word: "–", tone: "neutral", glyph: "○" };
  }
}

export function integrityInfo(s: string | null | undefined): { word: string; tone: Tone; glyph: string } {
  switch (s) {
    case "verified":
      return { word: "Verified", tone: "ok", glyph: "●" };
    case "verified-with-warnings":
      return { word: "Verified, with warnings", tone: "warn", glyph: "◐" };
    case "failed":
      return { word: "Not verified", tone: "bad", glyph: "■" };
    default:
      return { word: "No provenance", tone: "neutral", glyph: "○" };
  }
}

export const TONE_TEXT: Record<Tone, string> = {
  ok: "text-ontime",
  warn: "text-caution",
  bad: "text-late",
  info: "text-improve",
  unsure: "text-unsure",
  neutral: "text-muted",
};
