import { useCallback, useEffect, useState } from "react";

export type Screen = "overview" | "explorer" | "compare" | "intelligence" | "gate" | "reports";

export const SCREENS: { id: Screen; label: string; hint: string }[] = [
  { id: "overview", label: "Overview", hint: "Latest verdict and evidence" },
  { id: "explorer", label: "Benchmark Explorer", hint: "Every recorded run" },
  { id: "compare", label: "Run Comparison", hint: "Baseline against candidate" },
  { id: "intelligence", label: "System Intelligence", hint: "Provenance and integrity" },
  { id: "gate", label: "CI Regression Gate", hint: "Gate history and exit codes" },
  { id: "reports", label: "Reports", hint: "Markdown and JSON exports" },
];

export interface Route {
  screen: Screen;
  params: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const screen = (SCREENS.find((s) => s.id === path)?.id ?? "overview") as Screen;
  return { screen, params: new URLSearchParams(query) };
}

export function href(screen: Screen, params: Record<string, string | null | undefined> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const qs = p.toString();
  return `#/${screen}${qs ? `?${qs}` : ""}`;
}

export function useRoute(): [Route, (screen: Screen, params?: Record<string, string | null | undefined>) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((screen: Screen, params: Record<string, string | null | undefined> = {}) => {
    const next = href(screen, params);
    if (window.location.hash !== next) window.location.hash = next;
    else setRoute(parseHash(next));
  }, []);
  return [route, go];
}
