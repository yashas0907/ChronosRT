import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { Tour, buildTour } from "./components/Tour";
import { btn, cx } from "./components/ui";
import { useAsync } from "./hooks";
import { SCREENS, href, useRoute, type Screen } from "./router";
import { Compare } from "./screens/Compare";
import { Explorer } from "./screens/Explorer";
import { Gate } from "./screens/Gate";
import { Intelligence } from "./screens/Intelligence";
import { Overview } from "./screens/Overview";
import { Reports } from "./screens/Reports";

const GLYPH: Record<Screen, string> = {
  overview: "◫",
  explorer: "☰",
  compare: "⇄",
  intelligence: "◉",
  gate: "▣",
  reports: "▤",
};

/** Context the shell needs everywhere: target identity and the latest genuine gate pair. */
function useShellContext() {
  return useAsync(async (s) => {
    const ov = await api.overview(s);
    const g = ov.latest_genuine_gate;
    const full = g ? await api.gate(g.id, s).catch(() => null) : null;
    if (g) {
      // Warm the API's evaluation cache for the pair the tour and Compare open first; result unused here.
      void api.compare({ baseline: g.baseline, candidate: g.candidate, aa: full?.result?.noise?.repeat_run_id ?? null }).catch(() => undefined);
    }
    return {
      target: ov.targets[0] ?? null,
      agent: ov.agent_versions[ov.agent_versions.length - 1] ?? null,
      pair: g ? { b: g.baseline, c: g.candidate, aa: full?.result?.noise?.repeat_run_id ?? null, gateId: g.id } : null,
    };
  }, []);
}

export default function App() {
  const [route, go] = useRoute();
  const ctx = useShellContext();
  const health = useAsync((s) => api.health(s), []);
  const [navOpen, setNavOpen] = useState(false);
  const [tourAt, setTourAt] = useState<number | null>(null);
  const main = useRef<HTMLElement>(null);
  const tourOpener = useRef<HTMLElement | null>(null);

  const p = route.params;
  const screenMeta = SCREENS.find((s) => s.id === route.screen)!;
  const pair = ctx.data?.pair ?? null;
  const steps = useMemo(() => buildTour(pair), [pair]);

  useEffect(() => {
    document.title = `${screenMeta.label} · ChronosRT`;
    setNavOpen(false);
  }, [screenMeta.label]);

  // Move focus to the work area on screen change (not on first load), so keyboard and screen reader users land on the new content.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (tourAt === null) main.current?.focus({ preventScroll: false });
  }, [route.screen]); // eslint-disable-line react-hooks/exhaustive-deps

  const showStep = useCallback(
    (i: number) => {
      const st = steps[i];
      setTourAt(i);
      go(st.screen, st.params ?? {});
    },
    [steps, go],
  );
  const startTour = () => {
    tourOpener.current = document.activeElement as HTMLElement | null;
    showStep(0);
  };
  const endTour = useCallback(() => {
    setTourAt(null);
    tourOpener.current?.focus?.();
  }, []);

  const set = (params: Record<string, string | null | undefined>) => go(route.screen, params);
  const cmpSel = {
    b: p.get("b") ?? (p.has("b") ? null : pair?.b ?? null),
    c: p.get("c") ?? (p.has("c") ? null : pair?.c ?? null),
    aa: p.get("aa") ?? (p.has("b") || p.has("c") ? null : pair?.aa ?? null),
  };

  let screen: React.ReactNode;
  switch (route.screen) {
    case "overview":
      screen = <Overview />;
      break;
    case "explorer":
      screen = <Explorer runId={p.get("run")} onSelect={(id) => set({ run: id })} />;
      break;
    case "compare":
      screen = <Compare sel={cmpSel} onChange={(s) => set({ b: s.b ?? "", c: s.c ?? "", aa: s.aa })} />;
      break;
    case "intelligence":
      screen = <Intelligence runId={p.get("run")} onSelect={(id) => set({ run: id })} />;
      break;
    case "gate":
      screen = <Gate gateId={p.get("id") ? Number(p.get("id")) : null} onSelect={(id) => set({ id: String(id) })} />;
      break;
    case "reports":
      screen = (
        <Reports
          sel={{
            mode: p.get("mode") === "run" ? "run" : "compare",
            b: p.get("b") ?? (p.has("b") ? null : pair?.b ?? null),
            c: p.get("c") ?? (p.has("c") ? null : pair?.c ?? null),
            aa: p.get("aa") ?? (p.has("b") ? null : pair?.aa ?? null),
            run: p.get("run"),
          }}
          onChange={(s) => set({ mode: s.mode, b: s.b ?? "", c: s.c ?? "", aa: s.aa, run: s.run })}
        />
      );
      break;
  }

  const nav = (
    <nav aria-label="Screens">
      <ul className="grid gap-0.5">
        {SCREENS.map((s) => {
          const on = s.id === route.screen;
          return (
            <li key={s.id}>
              <a
                href={href(s.id)}
                aria-current={on ? "page" : undefined}
                className={cx(
                  "group flex min-h-10 items-center gap-3 rounded-md border-l-2 px-3 py-1.5 no-underline",
                  on ? "border-signal bg-sheet-2 text-ink" : "border-transparent text-muted hover:bg-sheet-2/60 hover:text-ink",
                )}
              >
                <span aria-hidden="true" className={cx("w-4 text-center", on ? "text-signal" : "text-faint")}>{GLYPH[s.id]}</span>
                <span className="min-w-0">
                  <span className="block font-cond text-[15px] leading-tight font-semibold">{s.label}</span>
                  <span className="block text-[12px] leading-tight text-faint">{s.hint}</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  const identity = (
    <div className="rounded-md border border-rule bg-ground/60 p-3 text-[12.5px]">
      <p className="tt-head">Target</p>
      <p className="mt-0.5 font-cond text-[14px] font-semibold text-ink">{ctx.data?.target ?? (ctx.loading ? "Loading…" : "No QNX target yet")}</p>
      {ctx.data?.agent && <p className="text-faint">agent {ctx.data.agent}</p>}
      <p className="mt-2 flex items-center gap-1.5">
        <span aria-hidden="true" className={health.data ? "text-ontime" : health.error ? "text-late" : "text-faint"}>{health.data ? "●" : health.error ? "■" : "○"}</span>
        <span className="text-muted">{health.data ? `API ${health.data.version} online` : health.error ? "API offline" : "Checking API"}</span>
      </p>
    </div>
  );

  const brand = (
    <a href={href("overview")} className="flex items-center gap-2.5 no-underline">
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
        <rect x="0.5" y="0.5" width="27" height="27" rx="5" fill="var(--color-sheet-2)" stroke="var(--color-rule-strong)" />
        <line x1="5" x2="23" y1="8" y2="8" stroke="var(--color-faint)" />
        <line x1="5" x2="23" y1="14" y2="14" stroke="var(--color-faint)" />
        <line x1="5" x2="23" y1="20" y2="20" stroke="var(--color-faint)" />
        <polyline points="7,8 9,14 11,20" fill="none" stroke="var(--color-ontime)" strokeWidth="2" />
        <polyline points="14,8 18,14 23,20" fill="none" stroke="var(--color-late)" strokeWidth="2" />
      </svg>
      <span className="leading-none">
        <span className="block font-cond text-[19px] font-bold tracking-tight text-ink">ChronosRT</span>
        <span className="block text-[11px] tracking-wide text-faint">QNX deadline regression</span>
      </span>
    </a>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-signal focus:px-3 focus:py-2 focus:text-signal-ink">
        Skip to content
      </a>

      <aside className="sticky top-0 hidden h-screen flex-col gap-6 border-r border-rule bg-sheet px-3 py-5 lg:flex" aria-label="Application">
        <div className="px-2">{brand}</div>
        {nav}
        <div className="mt-auto">{identity}</div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-rule bg-ground/95 backdrop-blur">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                className={cx(btn.ghost, "lg:hidden")}
                aria-expanded={navOpen}
                aria-controls="mobile-nav"
                onClick={() => setNavOpen((v) => !v)}
              >
                <span aria-hidden="true">☰</span> Menu
              </button>
              <div className="min-w-0">
                <h1 className="truncate font-cond text-[22px] leading-tight font-bold">{screenMeta.label}</h1>
                <p className="truncate text-[12.5px] text-faint">{ctx.data?.target ? `${ctx.data.target} · ${screenMeta.hint}` : screenMeta.hint}</p>
              </div>
            </div>
            <button type="button" className={btn.primary} onClick={tourAt === null ? startTour : endTour} data-testid="tour-button">
              {tourAt === null ? (
                <>
                  <span className="sm:hidden">Tour</span>
                  <span className="max-sm:hidden">Start guided tour</span>
                </>
              ) : (
                "End tour"
              )}
            </button>
          </div>
          {navOpen && (
            <div id="mobile-nav" className="border-t border-rule bg-sheet px-3 py-3 lg:hidden">
              {nav}
              <div className="mt-3">{identity}</div>
            </div>
          )}
        </header>

        <main id="main" ref={main} tabIndex={-1} className="px-4 py-5 outline-none sm:px-6" aria-label={screenMeta.label}>
          {screen}
          <footer className="mt-8 border-t border-rule pt-3 pb-24 text-[12px] text-faint">
            ChronosRT · VM measurements support relative comparison only; they do not establish real-time performance on physical hardware.
            Synthetic and simulator data are hatched and never pooled with QNX evidence.
          </footer>
        </main>
      </div>

      {tourAt !== null && <Tour steps={steps} index={tourAt} onIndex={showStep} onClose={endTour} />}
    </div>
  );
}
