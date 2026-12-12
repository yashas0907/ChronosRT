import type {
  Evaluation,
  GateRecord,
  HistogramResponse,
  Metric,
  Overview,
  RunInsights,
  RunMeta,
  SeriesResponse,
  TimelineResponse,
} from "./types";

export const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readError(r: Response): Promise<ApiError> {
  let detail = r.statusText;
  try {
    const body = await r.json();
    detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
  } catch {
    // No JSON body on a 5xx: the dev proxy answered because the API itself is unreachable.
    if (r.status >= 500) return new ApiError(r.status, `NetworkError: API unreachable (HTTP ${r.status})`);
  }
  return new ApiError(r.status, detail || `HTTP ${r.status}`);
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { signal });
  if (!r.ok) throw await readError(r);
  return (await r.json()) as T;
}

const q = (params: Record<string, string | number | null | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

const rid = (id: string) => encodeURIComponent(id);

export interface CompareParams {
  baseline: string;
  candidate: string;
  aa?: string | null;
  percentile?: number;
  threshold_pct?: number;
  miss_rate_tolerance?: number;
}

const compareQuery = (p: CompareParams) =>
  q({
    baseline: p.baseline,
    candidate: p.candidate,
    aa: p.aa,
    percentile: p.percentile,
    threshold_pct: p.threshold_pct,
    miss_rate_tolerance: p.miss_rate_tolerance,
  });

export const api = {
  health: (s?: AbortSignal) => getJson<{ status: string; version: string }>("/api/health", s),
  overview: (s?: AbortSignal) => getJson<Overview>("/api/overview", s),
  listRuns: (s?: AbortSignal) => getJson<RunMeta[]>("/api/runs", s),
  run: (id: string, s?: AbortSignal) => getJson<RunMeta>(`/api/runs/${rid(id)}`, s),
  insights: (id: string, s?: AbortSignal) => getJson<RunInsights>(`/api/runs/${rid(id)}/insights`, s),
  timeline: (id: string, opts: { start?: number | null; count?: number; buckets?: number } = {}, s?: AbortSignal) =>
    getJson<TimelineResponse>(
      `/api/runs/${rid(id)}/timeline?${q({ start: opts.start, count: opts.count ?? 48, buckets: opts.buckets ?? 240 })}`,
      s,
    ),
  samples: (id: string, maxPoints = 2000, s?: AbortSignal) =>
    getJson<SeriesResponse>(`/api/runs/${rid(id)}/samples?max_points=${maxPoints}`, s),
  histogram: (id: string, metric: Metric, bins = 40, s?: AbortSignal) =>
    getJson<HistogramResponse>(`/api/runs/${rid(id)}/histogram?metric=${metric}&bins=${bins}`, s),
  compare: (p: CompareParams, s?: AbortSignal) => getJson<Evaluation>(`/api/compare?${compareQuery(p)}`, s),
  gates: (s?: AbortSignal) => getJson<GateRecord[]>("/api/gates", s),
  gate: (id: number, s?: AbortSignal) => getJson<GateRecord>(`/api/gates/${id}`, s),
  async runGate(p: CompareParams): Promise<GateRecord> {
    const r = await fetch(`${BASE}/api/gates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(p),
    });
    if (!r.ok) throw await readError(r);
    return (await r.json()) as GateRecord;
  },
  async text(url: string, s?: AbortSignal): Promise<string> {
    const r = await fetch(url, { signal: s });
    if (!r.ok) throw await readError(r);
    return r.text();
  },
  async upload(text: string): Promise<RunMeta> {
    const r = await fetch(`${BASE}/api/runs`, {
      method: "POST",
      headers: { "content-type": "application/x-ndjson" },
      body: text,
    });
    if (!r.ok) throw await readError(r);
    return (await r.json()) as RunMeta;
  },
};

export const urls = {
  compareReport: (p: CompareParams) => `${BASE}/api/compare/report.md?${compareQuery(p)}`,
  compareJson: (p: CompareParams) => `${BASE}/api/compare?${compareQuery(p)}`,
  runReport: (id: string) => `${BASE}/api/runs/${rid(id)}/report.md`,
};
