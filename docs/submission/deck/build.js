// Builds docs/submission/ChronosRT-pitch.pptx from genuine project data.
// Every QNX figure here is taken from runs/ via the chronos CLI (see docs/submission/PITCH_DECK.md).
// Usage: cd docs/submission/deck && npm install && node build.js
const path = require("path");
const pptxgen = require("pptxgenjs");

const OUT = path.join(__dirname, "..", "ChronosRT-pitch.pptx");
const IMG = (f) => path.join(__dirname, "img", f);

// Dashboard tokens (host/dashboard/src/index.css)
const K = {
  ground: "0D1420", sheet: "111B2B", sheet2: "16233A", rule: "22324A", ruleStrong: "34486A",
  ink: "E6EDF5", muted: "A3B3C7", faint: "7A8DA5", signal: "F2C14E",
  late: "EF5A5F", ontime: "3FB68B", improve: "5FB3F0", unsure: "B79AF7", caution: "F59E5B",
  term: "0A101A",
};
const HEAD = "Bahnschrift";
const BODY = "Calibri";
const MONO = "Consolas";

const THEME = {
  name: "ChronosRT Night Sheet",
  headFontFace: HEAD,
  bodyFontFace: BODY,
  colors: {
    dk1: K.ground, lt1: K.ink, dk2: K.sheet, lt2: K.muted,
    accent1: K.signal, accent2: K.late, accent3: K.ontime, accent4: K.improve, accent5: K.unsure, accent6: K.caution,
    hlink: K.improve, folHlink: K.unsure,
  },
};

const DISCLOSURE =
  "Measurements: QNX 8.0.0 x86_64 in a VirtualBox 7.2 VM on a Hyper-V host. Relative evidence only, not a physical-hardware real-time guarantee.";

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in
pres.author = "Yashas P. Phatak";
pres.title = "ChronosRT: deadline regression testing for QNX";
pres.theme = { headFontFace: HEAD, bodyFontFace: BODY };

const footer = () => ({
  text: {
    text: DISCLOSURE,
    options: { x: 0.6, y: 7.02, w: 11.3, h: 0.28, fontSize: 10, color: K.faint, fontFace: BODY, margin: 0, valign: "middle" },
  },
});

pres.defineSlideMaster({
  title: "COVER",
  background: { color: K.ground },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.95, w: 6.4, h: 1.05, fontSize: 60, bold: true, color: K.ink, fontFace: HEAD, margin: 0, valign: "top", align: "left" }, text: "" } },
    footer(),
  ],
});

pres.defineSlideMaster({
  title: "CONTENT",
  background: { color: K.ground },
  objects: [
    { placeholder: { options: { name: "kicker", type: "body", x: 0.6, y: 0.38, w: 12.1, h: 0.3, fontSize: 12, bold: true, color: K.muted, fontFace: BODY, charSpacing: 2, margin: 0, valign: "top" }, text: "" } },
    { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.68, w: 12.1, h: 0.75, fontSize: 36, bold: true, color: K.ink, fontFace: HEAD, margin: 0, valign: "top", align: "left" }, text: "" } },
    footer(),
  ],
  slideNumber: { x: 12.13, y: 7.02, w: 0.6, h: 0.28, fontSize: 10, color: K.faint, align: "right", margin: 0 },
});

// ---------- helpers ----------
let uid = 0;
const nm = (s) => `${s}-${++uid}`;

function card(slide, x, y, w, h, o = {}) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    x, y, w, h, rectRadius: 0.06, objectName: nm(o.name || "card"),
    fill: { color: o.fill || K.sheet },
    line: { color: o.line || K.rule, width: o.lineWidth || 1, dashType: o.dash || "solid" },
  });
}

const nb = (v) => v.replace(/ (%|pp|ms|µs)(?![A-Za-z])/g, "\u00A0$1");
const nbAll = (t) => (typeof t === "string" ? nb(t) : t.map((r) => ({ ...r, text: nb(r.text) })));
function text(slide, t, x, y, w, h, o = {}) {
  slide.addText(nbAll(t), {
    x, y, w, h, isTextBox: true, margin: 0, valign: "top", fontFace: BODY, fontSize: 14, color: K.ink,
    objectName: nm(o.name || "text"), ...o,
  });
}

function eyebrow(slide, t, x, y, w, color = K.muted) {
  text(slide, t.toUpperCase(), x, y, w, 0.28, { fontSize: 11, bold: true, color, charSpacing: 2, name: "eyebrow" });
}

function frame(slide, x, y, w, h) {
  slide.addShape(pres.shapes.RECTANGLE, { x: x - 0.02, y: y - 0.02, w: w + 0.04, h: h + 0.04, fill: { color: K.ruleStrong }, line: { color: K.ruleStrong, width: 0 }, objectName: nm("frame") });
}

function arrow(slide, x1, y1, x2, y2, o = {}) {
  const flipH = x2 < x1, flipV = y2 < y1;
  slide.addShape(pres.shapes.LINE, {
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(Math.abs(x2 - x1), 0.0001), h: Math.max(Math.abs(y2 - y1), 0.0001),
    flipH, flipV, objectName: nm("arrow"),
    line: { color: o.color || K.muted, width: 1.5, endArrowType: "triangle", beginArrowType: o.both ? "triangle" : undefined },
  });
}

function content(kicker, title, section) {
  const s = pres.addSlide({ masterName: "CONTENT", sectionTitle: section });
  s.addText(kicker.toUpperCase(), { placeholder: "kicker" });
  s.addText(title, { placeholder: "title" });
  return s;
}

// ---------- 1. Cover + problem ----------
pres.addSection({ title: "Problem" });
{
  const s = pres.addSlide({ masterName: "COVER", sectionTitle: "Problem" });
  eyebrow(s, "QNX Global Hackathon 2026 · Developer Tooling", 0.6, 0.55, 6.4);
  s.addText("ChronosRT", { placeholder: "title" });
  text(s, "Deadline regression testing for QNX 8.0 real-time software", 0.6, 2.05, 6.4, 0.45, { fontSize: 20, color: K.muted });

  eyebrow(s, "The problem", 0.6, 2.95, 6.4, K.signal);
  const rows = [
    ["No crash", K.late, "A timing regression passes functional tests. It shows up later, as missed deadlines in the field."],
    ["2.8 pp", K.caution, "Two identical QNX runs on our VM differed by 2.8 points in miss rate. Noise can look like a regression."],
    ["Which build?", K.unsure, "Timing numbers rarely prove which binary ran, on which target, and whether the data has changed."],
  ];
  rows.forEach(([big, col, body], i) => {
    const y = 3.35 + i * 0.95;
    text(s, big, 0.6, y, 1.95, 0.75, { fontFace: HEAD, fontSize: 22, bold: true, color: col, name: "problem-figure" });
    text(s, body, 2.65, y + 0.02, 4.4, 0.8, { fontSize: 14, color: K.ink, name: "problem-text" });
  });
  text(s, "Yashas P. Phatak · open source, MIT licence", 0.6, 6.35, 6.4, 0.3, { fontSize: 12, color: K.faint });

  frame(s, 7.35, 0.95, 5.4, 4.263);
  s.addImage({ path: IMG("train-graph.png"), x: 7.35, y: 0.95, w: 5.4, h: 4.263, altText: "Train graph of recorded activations from run candidate-v4 on QNX 8.0: our task is held up in the VM, its wake-ups are delayed, then the backlog drains.", objectName: "train-graph" });
  text(s, "Train graph of our task's recorded activations, run candidate-v4 in the QNX 8.0 VM: releases every 1 ms, delayed wake-ups, then the backlog drains. Nothing is interpolated.",
    7.35, 5.35, 5.4, 0.75, { fontSize: 12, color: K.muted });
  s.addNotes("Real-time regressions don't crash. A build gets slower, passes every functional test, and misses deadlines in the field. Timing data is also noisy: two identical runs on our QNX VM differed by 2.8 points in miss rate. And timing numbers rarely say which binary ran where. ChronosRT answers all three with evidence. The picture is real recorded data from QNX 8.0 in a VM, not a mock-up.");
}

// ---------- 2. Solution ----------
pres.addSection({ title: "Solution" });
{
  const s = content("Solution", "One pipeline from QNX target to CI verdict", "Solution");
  const steps = [
    ["Measure", "A C agent on QNX 8.0 records release, wake, execution and end of every activation.", "pulse → MsgReceive\nClockCycles\nSCHED_FIFO"],
    ["Verify", "Each run returns with a provenance record that ingest re-checks every time.", "telemetry SHA256\nbinary SHA256 on target"],
    ["Decide", "Median and tail are tested separately, with intervals that keep bursts together.", "block bootstrap\nA/A noise floor"],
    ["Explain", "Deterministic rules keep measured facts apart from labelled hypotheses.", "offline · no API key\nno data leaves the host"],
    ["Enforce", "One command gates the build with an exit code, Markdown and JUnit.", "exit 0 PASS · 1 FAIL\n3 INCONCLUSIVE"],
  ];
  steps.forEach(([verb, body, detail], i) => {
    const x = 0.6 + i * 2.45, y = 1.7, w = 2.3, h = 3.75;
    card(s, x, y, w, h, { name: "step-card" });
    s.addShape(pres.shapes.OVAL, { x: x + 0.2, y: y + 0.22, w: 0.5, h: 0.5, fill: { color: K.sheet2 }, line: { color: K.signal, width: 1.25 }, objectName: nm("step-badge") });
    text(s, String(i + 1), x + 0.2, y + 0.22, 0.5, 0.5, { align: "center", valign: "middle", fontFace: HEAD, bold: true, fontSize: 16, color: K.signal, name: "step-number" });
    text(s, verb, x + 0.2, y + 0.9, w - 0.4, 0.45, { fontFace: HEAD, bold: true, fontSize: 22, name: "step-verb" });
    text(s, body, x + 0.2, y + 1.45, w - 0.4, 1.45, { fontSize: 14, color: K.ink, name: "step-body" });
    text(s, detail, x + 0.2, y + 2.85, w - 0.4, 0.75, { fontFace: MONO, fontSize: 10.5, color: K.muted, name: "step-detail" });
    if (i < 4) arrow(s, x + w + 0.01, y + h / 2, x + w + 0.14, y + h / 2, { color: K.faint });
  });
  card(s, 0.6, 5.7, 12.1, 0.9, { fill: K.sheet2, name: "shared-eval" });
  text(s, [
    { text: "One evaluate() everywhere. ", options: { bold: true, color: K.ink } },
    { text: "The CLI, the API, the reports and the dashboard call the same evaluation, so the dashboard can never show a different verdict from the CI gate. A test asserts this.", options: { color: K.muted } },
  ], 0.85, 5.82, 11.6, 0.7, { fontSize: 15, valign: "middle" });
  s.addNotes("ChronosRT is one pipeline. Measure on the QNX target, verify where the data came from, decide with statistics that respect bursts and noise, explain deterministically, and enforce in CI. Every surface shares one evaluate function, so CLI and dashboard cannot disagree.");
}

// ---------- 3. Product ----------
pres.addSection({ title: "Product" });
{
  const s = content("Product demonstration", "Six screens built around the recorded evidence", "Product");
  frame(s, 0.6, 1.65, 7.6, 4.75);
  s.addImage({ path: IMG("overview.png"), x: 0.6, y: 1.65, w: 7.6, h: 4.75, altText: "ChronosRT Overview screen: latest genuine QNX gate is REGRESSION, exit 1, execution p50 +307.1 %, with the evidence chain and the train graph.", objectName: "overview-screenshot" });
  text(s, "Overview of the genuine QNX gate baseline-v4 → candidate-v4: REGRESSION, exit 1.", 0.6, 6.5, 7.6, 0.3, { fontSize: 12, color: K.muted });
  const screens = [
    ["Overview", "Latest genuine verdict, evidence chain, train graph"],
    ["Benchmark Explorer", "Every recorded run, genuine and synthetic kept apart"],
    ["Run Comparison", "p50 and tail per metric, CIs against thresholds"],
    ["System Intelligence", "Provenance checks and findings for one run"],
    ["CI Regression Gate", "Gate history, exit codes, CI wiring"],
    ["Reports", "Markdown and JSON exports with reproduce command"],
  ];
  screens.forEach(([n, d], i) => {
    const y = 1.65 + i * 0.72;
    text(s, n, 8.6, y, 4.13, 0.3, { fontFace: HEAD, bold: true, fontSize: 15 });
    text(s, d, 8.6, y + 0.31, 4.13, 0.3, { fontSize: 12, color: K.muted });
  });
  card(s, 8.6, 6.0, 4.13, 0.5, { fill: K.sheet2, line: K.signal, name: "tour-callout" });
  text(s, "Guided judge tour: 7 steps on genuine QNX runs", 8.75, 6.0, 3.9, 0.5, { fontSize: 13, bold: true, color: K.signal, valign: "middle" });
  s.addNotes("The dashboard opens on the latest gate computed from genuine QNX telemetry: regression, exit code 1, execution median up 307 percent. Six screens, and a seven-step guided tour that walks a judge through verdict, evidence, train graph, statistics, intelligence, CI gate and report.");
}

// ---------- 4. QNX integration ----------
pres.addSection({ title: "QNX" });
{
  const s = content("QNX 8.0 integration", "Built on QNX primitives, executed on QNX 8.0", "QNX");
  const rows = [
    ["Periodic release", "ChannelCreate(_NTO_CHF_PRIVATE), timer_create(CLOCK_MONOTONIC) + SIGEV_PULSE, timer_settime(TIMER_ABSTIME)"],
    ["Waiting", "MsgReceive() on the private channel"],
    ["Attribution", "one-shot absolute timer re-armed per release"],
    ["Execution time", "ClockCycles() ÷ SYSPAGE_ENTRY(qtime)->cycles_per_sec"],
    ["Priority", "pthread_setschedparam(SCHED_FIFO), recorded if refused"],
    ["IPC workload", "MsgSend / MsgReceive / MsgReply round trips"],
    ["Build", "qcc, x86_64 + aarch64le, -Wall -Wextra: no warnings"],
  ];
  const hdr = (t) => ({ text: t, options: { bold: true, color: K.muted, fontSize: 11, fill: { color: K.sheet2 }, charSpacing: 1 } });
  s.addTable(
    [[hdr("CONCERN"), hdr("QNX MECHANISM")], ...rows.map(([a, b]) => [
      { text: a, options: { bold: true, color: K.ink, fontSize: 13, fontFace: BODY } },
      { text: b, options: { color: K.ink, fontSize: 11.5, fontFace: MONO } },
    ])],
    { x: 0.6, y: 1.65, w: 7.2, colW: [1.75, 5.45], fill: { color: K.sheet }, border: { type: "solid", pt: 0.75, color: K.rule }, margin: [0.06, 0.1, 0.06, 0.1], valign: "middle", rowH: 0.5, objectName: "qnx-table" },
  );

  eyebrow(s, "Captured from the target over SSH", 8.2, 1.65, 4.53);
  card(s, 8.2, 2.0, 4.53, 2.45, { fill: K.term, line: K.ruleStrong, name: "terminal" });
  text(s, [
    { text: "$ uname -a", options: { color: K.muted, breakLine: true } },
    { text: "QNX chronos-qnx 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64", options: { breakLine: true } },
    { text: "$ /data/chronosrt/test_core", options: { color: K.muted, breakLine: true } },
    { text: "test_core: all checks passed", options: { color: K.ontime, breakLine: true } },
    { text: "test_core_exit=0", options: { color: K.ontime, breakLine: true } },
    { text: "$ qnx-vm.ps1 deploy", options: { color: K.muted, breakLine: true } },
    { text: "binary verified: SHA256 9625db18bc06… on host and on the QNX target", options: { color: K.ontime } },
  ], 8.38, 2.13, 4.2, 2.25, { fontFace: MONO, fontSize: 11, color: K.ink, paraSpaceAfter: 2 });
  text(s, "Source: runs/20261207T085859Z-test_core-on-qnx.txt, 7 Dec 2026", 8.2, 4.52, 4.53, 0.3, { fontSize: 10.5, color: K.faint });

  card(s, 8.2, 5.0, 4.53, 1.3, { fill: K.sheet2, name: "lesson" });
  text(s, [
    { text: "Found on real QNX runs: ", options: { bold: true, color: K.caution } },
    { text: "when our task fell behind, agents 0.1 and 0.2 matched timer pulses to the wrong releases. 0.3 re-arms one timer per release. The flawed runs are kept as evidence.", options: { color: K.ink } },
  ], 8.38, 5.1, 4.2, 1.15, { fontSize: 13 });
  s.addNotes("The agent is QNX-native: a timer pulse into MsgReceive on a private channel, a one-shot absolute timer per release, ClockCycles for execution time, SCHED_FIFO, and a message-passing IPC workload. It cross-compiles with qcc for x86_64 and aarch64le with no warnings. On the right, genuine output from the target: QNX 8.0, unit tests passing, binary hash matching. Our first two agents were wrong, and real QNX runs showed it.");
}

// ---------- 5. Architecture ----------
pres.addSection({ title: "Architecture" });
{
  const s = content("Architecture", "Measurement on the target, analysis on the host", "Architecture");
  const node = (x, y, w, h, title, sub, o = {}) => {
    card(s, x, y, w, h, { fill: o.fill || K.sheet2, line: o.line || K.ruleStrong, name: "node" });
    text(s, [
      { text: title, options: { bold: true, fontSize: 14, color: K.ink, fontFace: HEAD, breakLine: !!sub } },
      ...(sub ? [{ text: sub, options: { fontSize: 10.5, color: K.muted, fontFace: MONO } }] : []),
    ], x + 0.12, y + 0.06, w - 0.24, h - 0.12, { valign: "middle", align: "center" });
  };
  // groups
  card(s, 0.6, 1.6, 3.5, 4.6, { fill: K.sheet, line: K.ruleStrong, name: "group-target" });
  eyebrow(s, "QNX 8.0 target · VM or board", 0.78, 1.7, 3.2, K.signal);
  card(s, 4.45, 1.6, 8.28, 4.6, { fill: K.sheet, line: K.ruleStrong, name: "group-host" });
  eyebrow(s, "Host · Windows or Linux", 4.63, 1.7, 5, K.signal);

  node(0.85, 2.05, 3.0, 1.15, "chronos-agent", "pulse → MsgReceive\nClockCycles · SCHED_FIFO");
  node(0.85, 3.45, 3.0, 0.9, "run.jsonl", "telemetry-v1, after the run");
  node(0.85, 4.7, 3.0, 0.75, "test_core", "unit tests on QNX");
  arrow(s, 2.35, 3.2, 2.35, 3.45);

  const A = 4.75, B = 7.45, C = 10.1, wA = 2.3, wB = 2.25, wC = 2.4;
  node(A, 2.05, wA, 0.85, "qnx-vm.ps1", "build · deploy · bench");
  node(A, 3.35, wA, 1.3, "provenance.txt", "command · exit · uname\ntelemetry SHA256\nbinary SHA256 ×2");
  node(B, 3.35, wB, 1.3, "ingest + verify", "7 checks · SQLite");
  node(C, 3.35, wC, 1.3, "evaluate()", "block bootstrap\nA/A floor\nChronos Intelligence");
  node(C, 2.05, wC, 0.85, "chronos gate → CI", "exit code · MD · JUnit");
  node(C, 5.1, wC, 0.85, "FastAPI → dashboard", "React · train graph");

  arrow(s, 3.85, 2.47, A, 2.47, { both: true });
  text(s, "qcc · scp · ssh", 3.88, 2.12, 0.85, 0.3, { fontSize: 9.5, color: K.muted, align: "center" });
  arrow(s, 3.85, 3.9, A, 3.9);
  text(s, "scp", 3.88, 3.58, 0.85, 0.3, { fontSize: 9.5, color: K.muted, align: "center" });
  arrow(s, A + wA / 2, 2.9, A + wA / 2, 3.35);
  arrow(s, A + wA, 4.0, B, 4.0);
  arrow(s, B + wB, 4.0, C, 4.0);
  arrow(s, C + wC / 2, 3.35, C + wC / 2, 2.9);
  arrow(s, C + wC / 2, 4.65, C + wC / 2, 5.1);

  text(s, "No I/O, networking or analysis inside the measurement loop. Chronos Intelligence runs on the host after collection; no AI service is called.",
    0.6, 6.35, 12.1, 0.5, { fontSize: 14, color: K.muted });
  s.addNotes("Two halves that never share a process. The agent measures on QNX and writes telemetry only after the last activation. The host script builds, deploys and benchmarks over SSH, and writes a provenance record. Ingest verifies it, evaluate runs the statistics and intelligence, and the same result goes to the CI gate and the dashboard.");
}

// ---------- 6. Methodology ----------
pres.addSection({ title: "Methodology" });
{
  const s = content("Measurement methodology", "Statistics that respect bursts and noise", "Methodology");
  const items = [
    ["Measured on the target", "Release, wake (CLOCK_MONOTONIC), execution (ClockCycles) and end of each activation. A miss is response time over the deadline. Warm-up discarded, no I/O in the loop."],
    ["Median and tail, with intervals", "p50 and p99 per metric. A change counts only if it exceeds the threshold and its 95 % confidence interval excludes zero."],
    ["Calibrated on an A/A repeat", "Two identical runs moved 2.82 pp in miss rate, so thresholds rise to twice the measured noise: miss tolerance 5.64 pp, execution p99 threshold 29.7 %."],
  ];
  items.forEach(([h, b], i) => {
    const y = 1.7 + i * 1.6;
    s.addShape(pres.shapes.OVAL, { x: 0.6, y, w: 0.45, h: 0.45, fill: { color: K.sheet2 }, line: { color: K.signal, width: 1.25 }, objectName: nm("badge") });
    text(s, String(i + 1), 0.6, y, 0.45, 0.45, { align: "center", valign: "middle", fontFace: HEAD, bold: true, fontSize: 14, color: K.signal });
    text(s, h, 1.25, y + 0.02, 5.2, 0.4, { fontFace: HEAD, bold: true, fontSize: 18 });
    text(s, b, 1.25, y + 0.45, 5.2, 1.05, { fontSize: 14, color: K.muted });
  });

  const cx = 6.95, cw = 5.78, cy = 1.65, ch = 4.95;
  card(s, cx, cy, cw, ch, { name: "ci-card" });
  eyebrow(s, "Why a block bootstrap", cx + 0.25, cy + 0.2, 5.2);
  text(s, "Our task's wake delay p99, two identical runs (A/A): 95 % CI of the change", cx + 0.25, cy + 0.52, 5.3, 0.55, { fontSize: 14, bold: true });
  // axis: -7 .. +3 ms
  const x0 = cx + 0.45, span = 4.9, lo = -7, hi = 3;
  const X = (v) => x0 + ((v - lo) / (hi - lo)) * span;
  const top = cy + 1.35, bot = cy + 3.55;
  s.addShape(pres.shapes.LINE, { x: X(0), y: top, w: 0.0001, h: bot - top, line: { color: K.ink, width: 1, dashType: "dash" }, objectName: "zero-line" });
  s.addShape(pres.shapes.LINE, { x: x0, y: bot, w: span, h: 0.0001, line: { color: K.ruleStrong, width: 1 }, objectName: "axis" });
  [-6, -4, -2, 0, 2].forEach((v) => text(s, (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v), X(v) - 0.3, bot + 0.05, 0.6, 0.25, { fontSize: 10.5, color: K.muted, align: "center" }));
  text(s, "ms", x0 + span - 0.05, bot + 0.05, 0.4, 0.25, { fontSize: 10.5, color: K.muted });
  const bar = (y, a, b, col, label, verdict) => {
    text(s, label, x0, y - 0.42, span, 0.3, { fontSize: 12.5, color: K.ink, fill: { color: K.sheet } });
    s.addShape(pres.shapes.RECTANGLE, { x: X(a), y, w: X(b) - X(a), h: 0.22, fill: { color: col }, line: { color: col, width: 0 }, objectName: nm("ci-bar") });
    text(s, verdict, x0, y + 0.27, span, 0.28, { fontSize: 12, bold: true, color: col, fill: { color: K.sheet } });
  };
  bar(cy + 1.75, -3.47, -0.29, K.caution, "Classic bootstrap  [−3.47, −0.29] ms", "▲ Excludes 0: a false “improvement”");
  bar(cy + 2.85, -5.87, 1.52, K.ontime, "Circular block bootstrap, blocks of 71  [−5.87, +1.52] ms", "● Spans 0: no change");
  text(s, "One hold-up hits many consecutive activations. Resampling blocks of ⌈√n⌉ activations keeps bursts together, with a fixed seed so every verdict is reproducible.",
    cx + 0.25, cy + 3.95, 5.3, 0.85, { fontSize: 13, color: K.muted });
  s.addNotes("Real-time samples are autocorrelated: one hold-up hits forty activations. On genuine QNX data, a classic bootstrap called two identical runs different. The circular block bootstrap did not. Then we calibrate on an A/A repeat: thresholds rise to twice the measured run-to-run noise.");
}

// ---------- 7. Findings ----------
pres.addSection({ title: "Findings" });
{
  const s = content("Genuine benchmark findings", "A ×3 workload change caught; platform noise ignored", "Findings");
  card(s, 0.6, 1.65, 5.7, 3.65, { name: "chart-card" });
  s.addChart(pres.charts.BAR, [
    { name: "baseline-v4", labels: ["Execution p50", "Execution p99"], values: [63.12, 287.46] },
    { name: "candidate-v4", labels: ["Execution p50", "Execution p99"], values: [256.98, 752.85] },
  ], {
    x: 0.75, y: 1.75, w: 5.4, h: 3.45, barDir: "col", barGapWidthPct: 60,
    chartColors: [K.muted, K.late],
    showTitle: true, title: "Execution time, µs (5 000 activations per run)", titleFontSize: 13, titleColor: K.ink, titleFontFace: "+mn-lt",
    showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 11, dataLabelColor: K.ink, dataLabelFontFace: "+mn-lt", dataLabelFormatCode: "0.0",
    showLegend: true, legendPos: "b", legendFontSize: 11, legendColor: K.muted, legendFontFace: "+mn-lt",
    catAxisLabelColor: K.muted, catAxisLabelFontSize: 11, catAxisLabelFontFace: "+mn-lt",
    valAxisLabelColor: K.muted, valAxisLabelFontSize: 10, valAxisLabelFontFace: "+mn-lt", valAxisMaxVal: 900,
    valGridLine: { color: K.rule, size: 0.5 }, catGridLine: { style: "none" },
    catAxisLineColor: K.ruleStrong, valAxisLineShow: false,
    objectName: "exec-chart",
  });

  const h = (t) => ({ text: t, options: { bold: true, color: K.muted, fontSize: 11, fill: { color: K.sheet2 }, charSpacing: 1 } });
  const verdict = (word, col, rest) => [
    { text: word, options: { bold: true, color: col, breakLine: true } },
    { text: nb(rest), options: { color: K.ink } },
  ];
  s.addTable([
    [h("GATE (QNX RUNS)"), h("RESULT"), h("EXIT")],
    [{ text: "v3: workload ×3", options: { bold: true } }, { text: verdict("▲ REGRESSION", K.late, "exec p50 +192.6 %; misses 80.24 → 87.70 % (CI +4.66 … +10.31 pp)") }, { text: "1", options: { fontFace: MONO, bold: true, color: K.late, align: "center" } }],
    [{ text: "v4 A/A: identical runs", options: { bold: true } }, { text: verdict("● PASS", K.ontime, "miss rate still moved 85.38 → 82.56 %: platform noise") }, { text: "0", options: { fontFace: MONO, bold: true, color: K.ontime, align: "center" } }],
    [{ text: "v4: workload ×3, A/A-calibrated", options: { bold: true } }, { text: verdict("▲ REGRESSION", K.late, "exec p50 +307.1 %, p99 +161.9 % (threshold 29.7 %); miss −1.96 pp within 5.64 pp tolerance") }, { text: "1", options: { fontFace: MONO, bold: true, color: K.late, align: "center" } }],
  ], {
    x: 6.6, y: 1.65, w: 6.13, colW: [1.75, 3.73, 0.65], fontSize: 12.5, color: K.ink, fontFace: BODY,
    fill: { color: K.sheet }, border: { type: "solid", pt: 0.75, color: K.rule }, margin: [0.07, 0.1, 0.07, 0.1], valign: "middle",
    rowH: [0.4, 1.0, 0.9, 1.25], objectName: "gate-table",
  });

  card(s, 0.6, 5.55, 12.1, 1.15, { fill: K.sheet2, line: K.caution, name: "vm-disclosure" });
  text(s, [
    { text: "◐ Measured in a VM, relative evidence only. ", options: { bold: true, color: K.caution } },
    { text: "Every figure times our own task, build against build, in VirtualBox on Hyper-V. Most activations miss the 1 ms deadline because the task often wakes late in this VM. This is not an evaluation of QNX, and no physical-hardware real-time claim is made.", options: { color: K.ink } },
  ], 0.85, 5.63, 11.6, 1.0, { fontSize: 14, valign: "middle" });
  s.addNotes("All numbers are from runs in the repository, QNX 8.0 in a VM. The v3 workload change regressed execution by 193 percent at the median. Two identical v4 runs pass, even though their miss rate moved almost three points: that is noise. With A/A calibration, the v4 candidate still regresses, plus 307 percent at the median, while its small miss-rate change is correctly ignored. The miss rate is high because our task often wakes late in this VM, and we say so. None of this evaluates QNX itself.");
}

// ---------- 8. Intelligence ----------
pres.addSection({ title: "Intelligence" });
{
  const s = content("Chronos Intelligence", "Facts apart from hypotheses, computed offline", "Intelligence");
  const cards = [
    ["● Fact", K.ontime, "solid", "Execution p50 63.12 → 256.98 µs (+307.1 %); the 95 % CI excludes zero."],
    ["◆ Hypothesis", K.unsure, "dash", "Execution does not track the workload change: ×3.00 workload, ×4.07 median execution."],
    ["◐ Data quality", K.caution, "solid", "VM comparison: valid relative to the same VM and config; absolute numbers do not transfer to hardware."],
    ["▸ Next measurement", K.improve, "solid", "Change one factor at a time: the runs differ in workload_param."],
  ];
  cards.forEach(([kind, col, dash, body], i) => {
    const x = 0.6 + (i % 2) * 3.6, y = 1.65 + Math.floor(i / 2) * 2.15, w = 3.4, hgt = 1.95;
    card(s, x, y, w, hgt, { line: col, dash, name: "finding" });
    text(s, kind.toUpperCase(), x + 0.22, y + 0.2, w - 0.44, 0.3, { fontSize: 12, bold: true, color: col, charSpacing: 1 });
    text(s, body, x + 0.22, y + 0.58, w - 0.44, 1.25, { fontSize: 14 });
  });
  text(s, "Real findings for baseline-v4 → candidate-v4 (chronos explain). Hypotheses are drawn dashed and never stated as fact.", 0.6, 6.05, 7.0, 0.55, { fontSize: 12, color: K.muted });

  frame(s, 8.0, 1.65, 4.73, 4.075);
  s.addImage({ path: IMG("intel-chain.png"), x: 8.0, y: 1.65, w: 4.73, h: 4.075, altText: "System Intelligence screen for candidate-v4: evidence chain of seven checks, six passing and the VM source check flagged as a warning.", objectName: "intelligence-screenshot" });
  text(s, "Seven provenance checks re-run for candidate-v4: six pass; the VM source is flagged as a warning.", 8.0, 5.85, 4.73, 0.55, { fontSize: 12, color: K.muted });
  s.addNotes("Chronos Intelligence is rules, not a model. No AI service and no API key. It labels every finding: measured facts, hypotheses the data is consistent with, data-quality limits, and the next measurement that would settle a hypothesis. These four are its real output for the v4 comparison.");
}

// ---------- 9. CI gate ----------
pres.addSection({ title: "CI gate" });
{
  const s = content("CI regression gate", "One command blocks the build", "CI gate");
  card(s, 0.6, 1.65, 6.7, 2.55, { fill: K.term, line: K.ruleStrong, name: "terminal" });
  text(s, [
    { text: "$ chronos gate baseline-v4.jsonl candidate-v4.jsonl \\", options: { color: K.muted, breakLine: true } },
    { text: "    --aa baseline-v4-repeat.jsonl --junit junit.xml", options: { color: K.muted, breakLine: true } },
    { text: "exec_ns  p50 +307.1%  p99 +161.9%  REGRESSION", options: { color: K.late, breakLine: true } },
    { text: "         threshold p50 10.0% / p99 29.7%", options: { breakLine: true } },
    { text: "misses   85.38% -> 83.42%  NO_CHANGE", options: { breakLine: true } },
    { text: "         tolerance 5.64%", options: { breakLine: true } },
    { text: "GATE     FAIL (REGRESSION) exit=1", options: { color: K.late, bold: true } },
  ], 0.8, 1.8, 6.35, 2.3, { fontFace: MONO, fontSize: 13.5, color: K.ink, paraSpaceAfter: 2 });
  text(s, "Real output, run 7 Dec 2026; file names shortened from runs/.", 0.6, 4.3, 6.7, 0.28, { fontSize: 10.5, color: K.faint });

  const codes = [["0", "PASS", K.ontime], ["1", "FAIL", K.late], ["3", "INCONCLUSIVE", K.unsure], ["2", "INPUT ERROR", K.caution]];
  codes.forEach(([c, l, col], i) => {
    const x = 0.6 + i * 1.7, y = 4.8, w = 1.58;
    card(s, x, y, w, 1.0, { line: col, name: "exit-code" });
    text(s, c, x + 0.15, y + 0.08, w - 0.3, 0.5, { fontFace: MONO, fontSize: 24, bold: true, color: col });
    text(s, l, x + 0.15, y + 0.6, w - 0.3, 0.3, { fontSize: 11, bold: true, color: K.ink, charSpacing: 1 });
  });
  text(s, "Same evaluation as the dashboard. Markdown and JUnit for the CI UI; GitHub Actions example in docs/REFERENCE.md.", 0.6, 6.0, 6.7, 0.6, { fontSize: 14, color: K.muted });

  frame(s, 7.73, 1.65, 5.0, 4.8);
  s.addImage({ path: IMG("gate-history.png"), x: 7.73, y: 1.65, w: 5.0, h: 4.8, altText: "CI Regression Gate screen: gate history with two regressions on genuine QNX runs, one improvement, and synthetic demo gates hatched and marked not QNX.", objectName: "gate-screenshot" });
  s.addNotes("In CI it is one command. Same evaluation as the dashboard, so they cannot disagree. Regression means exit code 1 and the build is blocked; too few samples gives 3, inconclusive, so nothing merges silently. The gate history marks which gates used genuine QNX runs; synthetic demo gates are hatched.");
}

// ---------- 10. Impact & future ----------
pres.addSection({ title: "Impact" });
{
  const s = content("Impact and future scope", "Timing evidence you can gate on", "Impact");
  const cols = [
    ["Impact", K.ontime, ["Catches deadline regressions in the same CI that runs functional tests", "Makes timing evidence auditable: which binary, which target, and whether the file changed", "Free and offline: MIT licence, no API keys, no data leaves the machine"]],
    ["Honest limits", K.caution, ["All QNX data so far comes from a VirtualBox VM on Hyper-V", "Physical QNX hardware is not yet tested", "Late wake-ups are detected, not yet attributed to a cause"]],
    ["Next", K.improve, ["Run on a physical QNX board; the aarch64le build is ready", "Attribute late wake-ups with QNX kernel event tracing (TraceEvent)", "Multi-task interference; link real application jobs in place of workloads"]],
  ];
  cols.forEach(([hd, col, items], i) => {
    const x = 0.6 + i * 4.1, y = 1.65, w = 3.9, hgt = 3.2;
    card(s, x, y, w, hgt, { name: "column" });
    text(s, hd.toUpperCase(), x + 0.25, y + 0.22, w - 0.5, 0.3, { fontSize: 12, bold: true, color: col, charSpacing: 2 });
    text(s, items.map((t, j) => ({ text: t, options: { bullet: { indent: 16 }, breakLine: j < items.length - 1 } })),
      x + 0.25, y + 0.65, w - 0.5, hgt - 0.85, { fontSize: 15, color: K.ink, paraSpaceAfter: 10 });
  });
  text(s, "Measured on QNX. Verified. Explained. Enforced in CI.", 0.6, 5.2, 12.1, 0.6, { fontFace: HEAD, fontSize: 26, bold: true, color: K.signal });
  text(s, "Open source under the MIT licence. Architecture, methodology, CLI and API reference, and the QNX VM runbook are in docs/.", 0.6, 5.95, 12.1, 0.5, { fontSize: 14, color: K.muted });
  s.addNotes("ChronosRT turns timing from a hunch into evidence. What it does not yet do, we say plainly: our QNX data is from a VM, and hardware is next, together with kernel event tracing to attribute late wake-ups.");
}

(async () => {
  await pres.writeFile({ fileName: OUT });
  const skill = process.env.PPTX_SKILL_DIR;
  if (skill) {
    const { applyTheme } = require(path.join(skill, "scripts", "apply_theme.js"));
    await applyTheme(OUT, THEME);
  }
  console.log("wrote", OUT);
})();
