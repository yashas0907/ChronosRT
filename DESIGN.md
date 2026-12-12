# ChronosRT design system

The ChronosRT dashboard (`host/dashboard`) is an operations tool. It is used by QNX real-time
engineers deciding whether a build may ship, and by reviewers who need to see why in a few
minutes. Every visual decision serves one story: **verdict first, then the evidence behind it,
then why it happened, then the action** (gate the build, export the report).

![Overview](docs/images/overview.png)

## 1. The Train Graph

The signature view is a Marey train graph, the 19th-century railway timetable diagram
that shows delays propagating. ChronosRT draws one "train" per recorded activation of
the periodic task:

| Station (row) | Recorded field | Meaning |
|---|---|---|
| RELEASE | `release_ns` | the absolute time the timer was scheduled to fire |
| WAKE | `wake_ns` | the time the task actually started running |
| END | `end_ns` | the time its work finished |

Time runs left to right. A path that drops almost vertically ran on time; a path that leans to
the right ran late. A small orange tick on the END row marks each activation's deadline
(`release + deadline`). Late paths are red and drawn at 2 px; on-time paths are green at 1 px.

Why this form and not a latency line chart:

* **It shows causality, not just magnitude.** In the recorded QNX VM runs the graph makes a
  scheduling stall unmistakable: releases continue on schedule while every wake piles up ~46 ms
  later, then the backlog drains. A percentile chart only says "p99 is 36 ms".
* **It separates the two halves of response time.** The RELEASE→WAKE segment is wake latency,
  the WAKE→END segment is execution. Chronos Intelligence reports which one dominates; the graph
  shows it.
* **It is honest.** Every vertex is a recorded timestamp from `/api/runs/{id}/timeline`. Nothing
  is interpolated, smoothed or resampled. Activations without monotonic release ≤ wake ≤ end
  timestamps are skipped and counted in a visible note; no point is estimated.

Interaction: the window opens centred on the worst response in the run. Earlier / Later / Jump to
worst move the window; the whole-run miss-density strip underneath is clickable. The graph is a
single tab stop: ← → select an activation, Home / End jump, Page Up / Page Down move the window.
The selected activation is drawn in signal amber and its recorded figures appear in a readout
below the graph (announced politely to screen readers). "Data table" shows the same window as an
accessible table.

![Train graph](docs/images/train-graph.png)

## 2. Visual world: night operations sheet

A dark railway-control sheet: deep navy ground, hairline rules and a faint 16 px construction
grid behind display zones (verdict band, train graph, run figures). There are no gradients,
glass, glows or decorative illustration.

### Colour tokens (`src/index.css`, Tailwind `@theme`)

| Token | Hex | Use |
|---|---|---|
| `ground` | `#0d1420` | page background, chart wells |
| `sheet` | `#111b2b` | panels |
| `sheet-2` | `#16233a` | table heads, raised readouts |
| `rule` / `rule-strong` | `#22324a` / `#34486a` | hairlines, grid |
| `ink` | `#e6edf5` | primary text |
| `muted` | `#a3b3c7` | secondary text |
| `faint` | `#7a8da5` | tertiary text, form field borders |
| `signal` | `#f2c14e` | **selection and primary actions only** |
| `late` | `#ef5a5f` | regression, deadline miss, failure |
| `ontime` | `#3fb68b` | pass, on time, verified |
| `improve` | `#5fb3f0` | improvement |
| `unsure` | `#b79af7` | inconclusive, hypotheses, non-QNX data |
| `caution` | `#f59e5b` | warnings, deadlines |

Amber is reserved: if something is amber it is either what you selected or what you can do next.

### Typography

* **Barlow Semi Condensed** (500/600/700) for labels, headings, column heads and large display
  figures: the condensed timetable voice. Column heads are 12 px uppercase with 0.07 em tracking
  (`.tt-head`).
* **Barlow** (400/500/600) for body text.
* System monospace for commands, hashes and run IDs.
* Tabular lining figures everywhere numbers align (`td`, `.num`).
* Display figures: 56 px (headline change), 40 px (secondary), 28 px (run figures), with the
  unit set at 0.42 em in muted ink so the number reads first.

Fonts are self-hosted WOFF2 under the SIL Open Font License 1.1 (`src/fonts/README.md`), so the
dashboard works fully offline.

## 3. Status grammar

Status is never carried by colour alone. Every state is a **glyph + word**, then coloured:

| State | Glyph | Word |
|---|---|---|
| Regression / FAIL | ▲ | Regression, FAIL |
| Improvement | ▼ | Improvement |
| No change / PASS / pass | ● | No change, PASS |
| Inconclusive | ◆ | Inconclusive |
| Warning | ◐ | warning, Verified with warnings |
| Failed check / not verified | ■ | failed, Not verified |
| Hypothesis | ◇ | Hypotheses |
| Not QNX data | ⊘ | Synthetic demo · not QNX |

**Non-QNX data is hatched.** Synthetic and simulator runs carry a diagonal hatch on table rows,
gate rows and run headers, and a ⊘ "not QNX" tag. They are never pooled with QNX evidence and
never headline the Overview (the backend exposes `latest_genuine_gate` for that).

## 4. Components

| Component | File | Notes |
|---|---|---|
| `Panel` | `components/ui.tsx` | hairline sheet; eyebrow + title header; optional construction grid |
| `Figure` | `components/ui.tsx` | condensed display numeral, unit, sub-line |
| `Status`, `VerdictMark`, `OutcomeMark`, `IntegrityMark` | `components/ui.tsx` | glyph + word grammar |
| `SourceTag` | `components/ui.tsx` | genuine vs hatched non-QNX source label |
| `EvidenceChain`, `CheckTable` | `components/Evidence.tsx` | each link is a check the backend re-ran |
| `Findings` | `components/Evidence.tsx` | facts, hypotheses (dashed border), data quality, next measurements kept apart |
| `TrainGraph`, `DensityStrip` | `components/TrainGraph.tsx` | signature view |
| `Histogram`, `SeriesChart`, `TrendChart`, `DeltaCI` | `components/Charts.tsx` | hand-built SVG, pixel-measured |
| `Markdown` | `components/Markdown.tsx` | renders ChronosRT reports without ever injecting HTML |
| `Tour` | `components/Tour.tsx` | seven-step non-modal judge walk-through |

`DeltaCI` draws a metric's change and its 95 % block-bootstrap interval against the ±threshold
band, so "significant and beyond the threshold" is visible as "interval entirely outside the band".

## 5. Screens

1. **Overview**: verdict band (latest genuine QNX gate, gate outcome and exit code, headline
   change, evidence chain), train graph of the latest genuine run, fleet figures, trend, activity.
2. **Benchmark Explorer**: sortable timetable of every run, upload, and run detail (figures,
   train graph, distribution, response series, findings, evidence, configuration).
3. **Run Comparison**: baseline / candidate / A/A selection, re-scoring, metric timetable with
   p50 and tail rows, intervals and thresholds, warnings, findings, stacked train graphs on one
   shared time axis, exports and the exact CLI command.
4. **System Intelligence**: evidence chain, check table, provenance record with full hashes,
   target identity.
5. **CI Regression Gate**: gate history, gate record, run-a-gate form, exit-code legend, CI YAML.
6. **Reports**: Markdown preview and downloads (Markdown, JSON).

![Comparison](docs/images/compare.png)

## 6. Responsive behaviour

* ≥ 1280 px: left rail (248 px) + work area; Overview, Intelligence and Gate add a right column.
* 1024–1279 px: rail stays; right columns stack below the main column.
* < 1024 px: the rail becomes a "Menu" disclosure in the sticky header.
* < 640 px: the tour button shortens to "Tour"; wide tables scroll inside their own container,
  never the page. Verified with no horizontal page overflow at 375, 768 and 1440 px.
* Charts measure their container with `ResizeObserver` and redraw at real pixel width (no
  stretched viewBox), so text in charts stays at its set size.

## 7. Accessibility (WCAG 2.2 AA)

* **Contrast**: all text tokens are ≥ 4.5:1 on every surface (lowest: `faint` on `sheet-2`,
  4.63:1). Form field borders use `faint` (5.1:1 on panels) to meet 1.4.11.
* **Colour independence (1.4.1)**: glyph + word on every status; late paths are also thicker and
  end visibly past their deadline tick; the selected activation's status is spelled out.
* **Keyboard**: skip link; every control reachable; visible 2 px amber focus ring
  (`:focus-visible`), including the visually hidden radios of segmented controls (inset ring on
  their label); the train graph is operable by keyboard; Esc closes the tour.
* **Focus not obscured (2.4.11)**: `scroll-padding-top` clears the sticky header and
  `scroll-padding-bottom` clears the tour card while it is open.
* **Target size (2.5.8)**: interactive targets are ≥ 24 px tall (sort headers and gate IDs were
  enlarged for this).
* **Structure**: one `h1` per screen, no skipped heading levels, labelled landmarks, every
  input has a `<label>`, tables have captions and scoped headers, `aria-sort` on sortable
  columns, `aria-current` on navigation and selected rows.
* **Live regions**: loading skeletons are `role=status`; errors are `role=alert`; the train graph
  readout, copy buttons, uploads and tour text announce politely.
* **Motion**: only a skeleton shimmer and short transitions; all disabled under
  `prefers-reduced-motion`.
* **Charts** have `role=img` with a text summary, and the train graph has a data-table
  alternative.

Verified by an automated DOM audit on all six screens (unnamed controls, unlabelled inputs,
duplicate IDs, heading order, broken ARIA references, target sizes), token contrast computation
and a manual keyboard pass. Not verified with a screen reader end to end.

## 8. Principles to keep

* Do not add a chart that hides recorded data behind an aggregate when the raw activations fit.
* Do not use amber for decoration.
* Do not show a QNX claim next to non-QNX data without the hatch and the ⊘ tag.
* Do not add decoration that does not help someone decide whether a build may ship.
