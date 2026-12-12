import { useEffect, useRef } from "react";
import type { Screen } from "../router";
import { btn } from "./ui";

export interface TourStep {
  screen: Screen;
  target: string;
  title: string;
  body: string;
  params?: Record<string, string | null | undefined>;
}

/** The three-minute judge walk-through. Each step points at real data on a real screen. */
export function buildTour(pair: { b: string; c: string; aa: string | null; gateId: number | null } | null): TourStep[] {
  const cmp = pair ? { b: pair.b, c: pair.c, aa: pair.aa } : {};
  return [
    {
      screen: "overview",
      target: "verdict",
      title: "1 · The verdict comes first",
      body: "The latest gate on genuine QNX 8.0 telemetry: the verdict, the CI exit code, and the change that caused it, with its baseline and candidate values.",
    },
    {
      screen: "overview",
      target: "evidence",
      title: "2 · Why you can trust it",
      body: "Every link was re-checked by the backend. The telemetry hash matches the hash taken at capture, and the agent binary hashed on the QNX target matches the binary built here.",
    },
    {
      screen: "overview",
      target: "train-graph",
      title: "3 · The train graph",
      body: "Each line is one recorded activation: timer release, thread wake, work end. Red lines missed the deadline. Use the arrow keys to step through the activations, or click the density strip to jump through the run.",
    },
    {
      screen: "compare",
      params: cmp,
      target: "compare-table",
      title: "4 · Statistics that hold up",
      body: "The median and the tail are tested separately. A circular block bootstrap keeps bursts of misses together, and an A/A repeat raises each threshold to twice the measured noise, so platform jitter is not reported as a regression.",
    },
    {
      screen: "compare",
      params: cmp,
      target: "findings",
      title: "5 · Facts apart from hypotheses",
      body: "Chronos Intelligence is deterministic and runs on the host after collection. Measured facts, labelled hypotheses, data-quality limits and the next runs worth taking are kept apart, and no AI service is called.",
    },
    {
      screen: "gate",
      params: pair?.gateId ? { id: String(pair.gateId) } : {},
      target: "gate-record",
      title: "6 · Gate it in CI",
      body: "The same evaluation runs as chronos gate in CI: exit 0 PASS, 1 REGRESSION, 3 INCONCLUSIVE, with JUnit output. The exact command is ready to copy.",
    },
    {
      screen: "reports",
      params: pair ? { mode: "compare", ...cmp } : {},
      target: "report",
      title: "7 · Ship the evidence",
      body: "One click exports a Markdown report with the verdict, confidence intervals, the provenance chain and the reproduce command, ready to attach to a review.",
    },
  ];
}

export function Tour({
  steps,
  index,
  onIndex,
  onClose,
}: {
  steps: TourStep[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const step = steps[index];

  useEffect(() => {
    card.current?.focus();
    document.documentElement.classList.add("tour-open");
    return () => document.documentElement.classList.remove("tour-open");
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Highlight the target once the screen has rendered it.
  useEffect(() => {
    let el: Element | null = null;
    let tries = 0;
    let raf = 0;
    const find = () => {
      el = document.querySelector(`[data-tour="${step.target}"]`);
      if (el) {
        el.setAttribute("data-tour-active", "true");
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        (el as HTMLElement).scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
      } else if (tries++ < 1800) raf = requestAnimationFrame(find); // up to ~30 s: comparisons can take seconds
    };
    find();
    return () => {
      cancelAnimationFrame(raf);
      el?.removeAttribute("data-tour-active");
    };
  }, [step.target, step.screen, index]);

  const last = index === steps.length - 1;
  return (
    <div
      ref={card}
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      tabIndex={-1}
      className="fixed right-4 bottom-4 left-4 z-50 rounded-md border border-signal/70 bg-sheet-2 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.55)] sm:left-auto sm:w-[400px]"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="tt-head text-signal">Guided tour · {index + 1} of {steps.length}</p>
        <button type="button" onClick={onClose} className={btn.ghost} aria-label="End guided tour">
          End tour
        </button>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-rule" aria-hidden="true">
        <div className="h-full bg-signal transition-[width] duration-300" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
      </div>
      <div aria-live="polite">
        <h2 id="tour-title" className="mt-3 font-cond text-[19px] font-semibold">{step.title}</h2>
        <p id="tour-body" className="mt-1 text-[14px] text-muted">{step.body}</p>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2">
        <button type="button" className={btn.secondary} disabled={index === 0} onClick={() => onIndex(index - 1)}>
          Back
        </button>
        <button type="button" className={btn.primary} onClick={() => (last ? onClose() : onIndex(index + 1))}>
          {last ? "Finish" : "Next"}
        </button>
      </div>
      <p className="mt-2 text-[12px] text-faint">Esc closes the tour. The page stays usable while it is open.</p>
    </div>
  );
}
