import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { Histogram } from "../components/Charts";
import { Markdown } from "../components/Markdown";
import { TrainGraphView, isDrawable, naturalSpan } from "../components/TrainGraph";
import { fmtNs, fmtPct, fmtPp, fmtSignedPct, provenance, shortRun, sourceInfo, verdictInfo } from "../format";
import { href, parseHash } from "../router";
import { headline } from "../screens/Overview";
import type { Evaluation, GateRecord, Overview, RunMeta, TimelineResponse } from "../types";

// ------------------------------------------------------------------ fixtures

const d = (v: number) => ({ count: 100, min: v, max: v * 2, mean: v, stdev: 1, p50: v, p90: v, p95: v, p99: v * 1.5, p99_9: v * 1.8 });

function run(id: string, source: RunMeta["source"]): RunMeta {
  const qnx = source === "qnx-vm" || source === "qnx-hw";
  return {
    run_id: id,
    label: shortRun(id),
    environment: qnx ? "vm" : "synthetic-test",
    os: qnx ? "QNX" : "SYNTHETIC",
    created_utc: "2026-12-06T16:00:00Z",
    ingested_utc: "2026-12-06T16:01:00Z",
    agent_version: "0.3.1",
    platform: { os: qnx ? "QNX" : "SYNTHETIC", release: "8.0.0", machine: "x86pc", cpu_count: 2, environment: "vm" },
    config: { engine: "pulse", workload: "cpu", workload_param: 20000, period_ns: 1e6, deadline_ns: 1e6, priority: 50 },
    build: { commit: "63e4a21d76ef", compiler: "12.2.0", target: "qnx" },
    source,
    integrity_status: qnx ? "verified-with-warnings" : "failed",
    summary: {
      run_id: id, label: shortRun(id), environment: "vm", os: "QNX", is_qnx: qnx, engine: "pulse", workload: "cpu",
      period_ns: 1e6, deadline_ns: 1e6, samples: 100, misses: 2, miss_rate: 0.02, skipped_releases: 0, releases_due: 100,
      effective_miss_rate: 0.02, max_consecutive_misses: 1, status: "ok", warnings: [],
      latency_ns: d(10_000), exec_ns: d(200_000), response_ns: d(210_000),
      period: { min_interval_ns: 990_000, max_interval_ns: 1_010_000, jitter_ns: 20_000, interval_stdev_ns: 3000 },
    },
  };
}

const B = "20261206T160550Z-baseline-v4";
const C = "20261206T160604Z-candidate-v4";
const AA = "20261206T160557Z-baseline-v4-repeat";

const evaluation: Evaluation = {
  baseline_run_id: B,
  candidate_run_id: C,
  verdict: "REGRESSION",
  reasons: ["exec_ns p99 287462 -> 752855 ns"],
  metrics: [
    { metric: "response_ns", percentile: 99, baseline: 100, candidate: 90, delta: -10, delta_pct: -10, ci_low: -15, ci_high: -5, baseline_p50: 50, candidate_p50: 45, p50_delta_pct: -10, p50_ci_low: -6, p50_ci_high: -4, tail_verdict: "IMPROVEMENT", p50_verdict: "IMPROVEMENT", tail_threshold_pct: 10, p50_threshold_pct: 10, verdict: "IMPROVEMENT" },
    { metric: "exec_ns", percentile: 99, baseline: 287462, candidate: 752855, delta: 465393, delta_pct: 161.9, ci_low: 343274, ci_high: 563515, baseline_p50: 63000, candidate_p50: 256476, p50_delta_pct: 307.1, p50_ci_low: 190000, p50_ci_high: 195000, tail_verdict: "REGRESSION", p50_verdict: "REGRESSION", tail_threshold_pct: 29.7, p50_threshold_pct: 10, verdict: "REGRESSION" },
  ],
  baseline_miss_rate: 0.8538,
  candidate_miss_rate: 0.8342,
  miss_verdict: "NO_CHANGE",
  miss_ci_low: -0.05,
  miss_ci_high: 0.01,
  miss_tolerance: 0.0564,
  warnings: ["config 'workload_param' differs: baseline=20000 candidate=60000"],
  noise: { calibrated: true, source: `${B} vs ${AA}`, factor: 2, repeat_run_id: AA },
  integrity: {
    baseline: null,
    candidate: {
      source: "qnx-vm", genuine_qnx: true, status: "verified-with-warnings", provenance: null,
      checks: [
        { check: "source", status: "warn", detail: "QNX 8.0.0 x86pc (virtual machine)" },
        { check: "telemetry hash", status: "pass", detail: "SHA256 matches" },
        { check: "binary identity", status: "pass", detail: "target binary matches local build" },
      ],
    },
  },
  intelligence: {
    summary: "REGRESSION: exec p50 +307.1%",
    engine: "chronos-intelligence (deterministic) 0.1.0",
    findings: [
      { id: "f1", kind: "fact", severity: "warn", title: "Exec grew", detail: "p50 up", evidence: { exec_p50_ns: 256476 } },
      { id: "h1", kind: "hypothesis", severity: "info", title: "Workload scaling", detail: "consistent with x3", evidence: {} },
    ],
  },
  gate: { exit_code: 1, outcome: "FAIL", command: `chronos gate ${B} ${C} --aa ${AA}`, evidence: "genuine QNX" },
};

const genuineGate: GateRecord = { id: 3, created_utc: "2026-12-06T16:43:45Z", baseline: B, candidate: C, verdict: "REGRESSION", exit_code: 1, source: "demo", summary: "Regression", genuine: true };
const synthGate: GateRecord = { id: 5, created_utc: "2026-12-06T16:43:46Z", baseline: "synthetic-demo-aa-a", candidate: "synthetic-demo-short", verdict: "INCONCLUSIVE", exit_code: 3, source: "demo", summary: "too few samples", genuine: false };

const overview: Overview = {
  runs_total: 3, runs_genuine: 2, runs_synthetic: 1, gates_total: 2,
  gate_verdicts: { REGRESSION: 1, IMPROVEMENT: 0, NO_CHANGE: 0, INCONCLUSIVE: 1 },
  integrity: { verified: 0, "verified-with-warnings": 2, failed: 1 },
  latest: run(C, "qnx-vm"),
  latest_gate: synthGate,
  latest_genuine_gate: genuineGate,
  targets: ["QNX 8.0.0 x86pc · vm"],
  agent_versions: ["0.3.1"],
  trend: [],
  activity: [],
};

function timeline(samples: [number, number, number, number][], extra: Partial<TimelineResponse> = {}): TimelineResponse {
  return {
    run_id: C, total: 100, start: 10, count: samples.length, worst_seq: samples[1]?.[0] ?? 0, worst_start: 10,
    period_ns: 1e6, deadline_ns: 1e6,
    samples: samples.map(([seq, r, w, e]) => ({ seq, release_ns: r, wake_ns: w, end_ns: e, latency_ns: w - r, exec_ns: e - w, response_ns: e - r, miss: e - r > 1e6 ? 1 : 0 })),
    density: [{ start: 0, end: 50, miss_fraction: 0.2, max_response_ns: 3e6 }, { start: 50, end: 100, miss_fraction: 0, max_response_ns: 5e5 }],
    ...extra,
  };
}

const tl = timeline([
  [10, 1e9, 1e9 + 1e5, 1e9 + 3e5],
  [11, 1e9 + 1e6, 1e9 + 2.5e6, 1e9 + 3.2e6], // late
  [12, 1e9 + 2e6, 1e9 + 2.1e6, 1e9 + 2.4e6],
]);

function mockFetch(routes: Record<string, unknown>) {
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  return vi.fn(async (url: string) => {
    const key = keys.find((k) => url.startsWith(k));
    if (!key) return new Response(JSON.stringify({ detail: `no route ${url}` }), { status: 404 });
    const body = routes[key];
    return typeof body === "string" ? new Response(body, { status: 200 }) : new Response(JSON.stringify(body), { status: 200 });
  });
}

const routes = {
  "/api/health": { status: "ok", version: "0.1.0" },
  "/api/overview": overview,
  "/api/gates/3": { ...genuineGate, result: evaluation },
  "/api/gates": [synthGate, genuineGate],
  "/api/runs": [run(B, "qnx-vm"), run(C, "qnx-vm"), run("synthetic-demo-aa-a", "synthetic")],
  [`/api/runs/${C}/timeline`]: tl,
  [`/api/runs/${C}/insights`]: { run_id: C, integrity: evaluation.integrity!.candidate, findings: evaluation.intelligence!.findings, engine: "x" },
  [`/api/runs/${C}/histogram`]: { metric: "response_ns", edges: [0, 1e6, 2e6], counts: [2, 1], deadline_ns: 1e6 },
  [`/api/runs/${C}/samples`]: { run_id: C, total: 3, stride: 1, deadline_ns: 1e6, period_ns: 1e6, seq: [0, 1, 2], latency_ns: [1, 2, 3], exec_ns: [1, 2, 3], response_ns: [1, 2e6, 3], miss: [0, 1, 0] },
  [`/api/runs/${C}`]: run(C, "qnx-vm"),
  [`/api/runs/${B}/timeline`]: { ...tl, run_id: B },
  "/api/compare/report.md": "# Report\n\n| a | b |\n|---|---|\n| 1 | 2 |\n",
  "/api/compare": evaluation,
};

// ------------------------------------------------------------------ units

describe("format", () => {
  it("formats durations, percentages and points", () => {
    expect(fmtNs(512)).toBe("512 ns");
    expect(fmtNs(12_340)).toBe("12.34 µs");
    expect(fmtNs(1_500_000)).toBe("1.500 ms");
    expect(fmtNs(null)).toBe("–");
    expect(fmtPct(0.0123)).toBe("1.23%");
    expect(fmtSignedPct(12.34)).toBe("+12.3%");
    expect(fmtSignedPct(null)).toBe("n/a");
    expect(fmtPp(-0.0196, 1)).toBe("-2.0 pp");
  });
  it("never labels non-QNX data as QNX", () => {
    expect(sourceInfo("qnx-vm").genuine).toBe(true);
    expect(sourceInfo("synthetic").genuine).toBe(false);
    expect(sourceInfo("posix-sim").label).toMatch(/not QNX/);
    expect(sourceInfo(undefined).genuine).toBe(false);
    expect(provenance("SYNTHETIC", "synthetic-test").tone).toBe("bad");
  });
  it("pairs every verdict with a word and a glyph", () => {
    for (const v of ["REGRESSION", "IMPROVEMENT", "NO_CHANGE", "INCONCLUSIVE"]) {
      const i = verdictInfo(v);
      expect(i.word.length).toBeGreaterThan(0);
      expect(i.glyph.length).toBeGreaterThan(0);
    }
  });
  it("shortens run ids", () => {
    expect(shortRun(C)).toBe("candidate-v4");
    expect(shortRun("synthetic-demo-aa-a")).toBe("synthetic-demo-aa-a");
  });
});

describe("router", () => {
  it("round-trips screens and params", () => {
    const r = parseHash(href("compare", { b: B, c: C, aa: null }));
    expect(r.screen).toBe("compare");
    expect(r.params.get("b")).toBe(B);
    expect(r.params.has("aa")).toBe(false);
    expect(parseHash("#/nonsense").screen).toBe("overview");
  });
});

describe("headline", () => {
  it("picks the largest regressing change", () => {
    const h = headline(evaluation)!;
    expect(h.m.metric).toBe("exec_ns");
    expect(h.which).toBe("p50");
    expect(h.pct).toBeCloseTo(307.1);
  });
});

describe("TrainGraph", () => {
  it("draws exactly one path per recorded activation and marks late ones", () => {
    const { container } = render(<TrainGraphView data={tl} />);
    expect(container.querySelectorAll("svg polyline")).toHaveLength(3);
    expect(screen.getByText(/1 late/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /activations 10 to 12 of 100, 1 of 3 late/ })).toBeInTheDocument();
    // window opens on the worst activation
    expect(screen.getByText("#11")).toBeInTheDocument();
    expect(screen.getByText(/Late by/)).toBeInTheDocument();
  });
  it("moves the selection with the keyboard", () => {
    render(<TrainGraphView data={tl} />);
    fireEvent.keyDown(screen.getByRole("group"), { key: "ArrowRight" });
    expect(screen.getByText("#12")).toBeInTheDocument();
    expect(screen.getByText("On time")).toBeInTheDocument();
  });
  it("never invents points for incomplete activations", () => {
    const bad = timeline([
      [1, 1e9, 1e9 + 1e5, 1e9 + 2e5],
      [2, 1e9 + 1e6, 1e9 + 0.5e6, 1e9 + 1.2e6], // wake before release
    ]);
    expect(isDrawable(bad.samples[1])).toBe(false);
    const { container } = render(<TrainGraphView data={bad} />);
    expect(container.querySelectorAll("svg polyline")).toHaveLength(1);
    expect(screen.getByText(/1 activation in this window lack/)).toBeInTheDocument();
  });
  it("offers a data table alternative and a shared-span helper", () => {
    render(<TrainGraphView data={tl} />);
    fireEvent.click(screen.getByRole("button", { name: "Data table" }));
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(naturalSpan(tl)).toBeCloseTo(3.2e6);
  });
  it("moves the window from the controls", () => {
    const onWindow = vi.fn();
    render(<TrainGraphView data={tl} onWindow={onWindow} />);
    fireEvent.click(screen.getByRole("button", { name: /Later/ }));
    expect(onWindow).toHaveBeenCalledWith(13);
    fireEvent.click(screen.getByRole("button", { name: "Jump to worst" }));
    expect(onWindow).toHaveBeenLastCalledWith(null);
  });
});

describe("charts and markdown", () => {
  it("marks histogram bins past the deadline", () => {
    render(<Histogram title="h" edges={[0, 10, 20, 30]} counts={[1, 5, 2]} deadlineNs={15} />);
    const bars = screen.getAllByTestId("hist-bar");
    expect(bars).toHaveLength(3);
    expect(bars.map((b) => b.getAttribute("data-late"))).toEqual(["false", "false", "true"]);
  });
  it("renders tables and never injects HTML", () => {
    const { container } = render(<Markdown text={"# T\n\n| a | b |\n|---|---|\n| **1** | <img src=x onerror=alert(1)> |\n"} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x");
  });
});

// ------------------------------------------------------------------ app

describe("App", () => {
  beforeEach(() => {
    window.location.hash = "";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("headlines the latest genuine gate, never the synthetic one", async () => {
    vi.stubGlobal("fetch", mockFetch(routes));
    render(<App />);
    const verdict = await screen.findByRole("heading", { name: /Regression/i, level: 2 });
    expect(verdict).toBeInTheDocument();
    expect(screen.getByText("+307.1%")).toBeInTheDocument();
    expect(screen.queryByText(/too few samples/)).toBeNull();
    expect(screen.getByRole("list", { name: "Evidence chain" })).toHaveTextContent("Binary identity");
    await waitFor(() => expect(document.querySelectorAll("svg polyline").length).toBeGreaterThanOrEqual(3));
  });

  it("explains when the API is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<App />);
    expect(await screen.findByText(/Could not load the overview/)).toBeInTheDocument();
    expect(screen.getByText(/chronos serve/)).toBeInTheDocument();
  });

  it("hatches non-QNX runs in the explorer", async () => {
    vi.stubGlobal("fetch", mockFetch(routes));
    window.location.hash = "#/explorer";
    render(<App />);
    expect(await screen.findByText("Synthetic demo · not QNX")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "synthetic-demo-aa-a" }).closest("tr")).toHaveClass("hatched");
  });

  it("compares with the latest genuine pair by default", async () => {
    vi.stubGlobal("fetch", mockFetch(routes));
    window.location.hash = "#/compare";
    render(<App />);
    expect(await screen.findByText("REGRESSION: exec p50 +307.1%")).toBeInTheDocument();
    expect(screen.getByText(/Thresholds raised to 2×/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Hypotheses" })).toHaveTextContent("Workload scaling");
  });

  it("runs the guided tour and closes it with Escape", async () => {
    vi.stubGlobal("fetch", mockFetch(routes));
    render(<App />);
    await screen.findByRole("heading", { name: /Regression/i, level: 2 });
    fireEvent.click(screen.getByTestId("tour-button"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("1 of 7");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("2 of 7");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
