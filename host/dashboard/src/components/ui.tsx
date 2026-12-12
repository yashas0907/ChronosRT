import { useState, type ReactNode } from "react";
import { TONE_TEXT, integrityInfo, sourceInfo, verdictInfo, outcomeInfo, type Tone } from "../format";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** A state shown as glyph + word, coloured by tone. Colour is never the only signal. */
export function Status({
  tone,
  glyph,
  word,
  className,
  size = "sm",
}: {
  tone: Tone;
  glyph: string;
  word: string;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  const sz = size === "lg" ? "text-lg" : size === "md" ? "text-[15px]" : "text-[13px]";
  return (
    <span className={cx("inline-flex items-center gap-1.5 font-cond font-semibold whitespace-nowrap", sz, TONE_TEXT[tone], className)}>
      <span aria-hidden="true" className="text-[0.8em] leading-none">
        {glyph}
      </span>
      <span>{word}</span>
    </span>
  );
}

export const VerdictMark = ({ verdict, size }: { verdict: string | null | undefined; size?: "sm" | "md" | "lg" }) => {
  const v = verdictInfo(verdict);
  return <Status {...v} size={size} />;
};

export const OutcomeMark = ({ code, size }: { code: number | null | undefined; size?: "sm" | "md" | "lg" }) => {
  const v = outcomeInfo(code);
  return <Status {...v} size={size} />;
};

export const IntegrityMark = ({ status }: { status: string | null | undefined }) => {
  const v = integrityInfo(status);
  return <Status {...v} />;
};

/** Source tag. Non-QNX data is hatched so it can never be mistaken for target evidence. */
export function SourceTag({ source, className }: { source: string | null | undefined; className?: string }) {
  const s = sourceInfo(source);
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-px font-cond text-[12px] font-semibold tracking-wide uppercase whitespace-nowrap",
        s.genuine ? "border-rule-strong text-ink" : "hatched border-unsure/60 text-unsure",
        className,
      )}
    >
      <span aria-hidden="true">{s.genuine ? "◉" : "⊘"}</span>
      {s.label}
    </span>
  );
}

export function Panel({
  title,
  eyebrow,
  actions,
  children,
  className,
  bodyClassName,
  id,
  grid,
  as: Tag = "section",
  tour,
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  grid?: boolean;
  as?: "section" | "div" | "article";
  tour?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <Tag
      id={id}
      data-tour={tour}
      aria-labelledby={title ? headingId : undefined}
      className={cx("min-w-0 rounded-md border border-rule bg-sheet", className)}
    >
      {(title || actions || eyebrow) && (
        <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-rule px-4 pt-3 pb-2.5">
          <div className="min-w-0">
            {eyebrow && <div className="tt-head mb-0.5">{eyebrow}</div>}
            {title && (
              <h2 id={headingId} className="font-cond text-[17px] leading-tight font-semibold text-ink">
                {title}
              </h2>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(grid && "grid-field", "p-4", bodyClassName)}>{children}</div>
    </Tag>
  );
}

/** Large condensed display figure, timetable style. */
export function Figure({
  label,
  value,
  unit,
  sub,
  tone,
  size = "md",
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  size?: "md" | "lg" | "xl";
}) {
  const vs = size === "xl" ? "text-[56px] leading-[0.9]" : size === "lg" ? "text-[40px] leading-none" : "text-[28px] leading-none";
  return (
    <div className="min-w-0">
      <div className="tt-head">{label}</div>
      <div className={cx("mt-1.5 flex items-baseline gap-1 font-cond font-bold tracking-tight num", vs, tone ? TONE_TEXT[tone] : "text-ink")}>
        <span>{value}</span>
        {unit && <span className="text-[0.42em] font-semibold tracking-normal text-muted">{unit}</span>}
      </div>
      {sub && <div className="mt-1.5 text-[13px] text-muted">{sub}</div>}
    </div>
  );
}

export function Skeleton({ className, label = "Loading" }: { className?: string; label?: string }) {
  return (
    <div role="status" aria-live="polite" className={cx("skeleton", className)}>
      <span className="sr-only">{label}…</span>
    </div>
  );
}

export function ErrorNote({ error, retry, what }: { error: Error; retry?: () => void; what?: string }) {
  const offline = /fetch|network|Failed to fetch|ECONNREFUSED|NetworkError/i.test(error.message);
  return (
    <div role="alert" className="rounded-md border border-late/50 bg-late/10 p-4 text-[14px]">
      <p className="font-cond text-[15px] font-semibold text-late">
        <span aria-hidden="true">■ </span>
        {what ? `Could not load ${what}` : "Something went wrong"}
      </p>
      <p className="mt-1 text-muted">
        {offline
          ? "The ChronosRT API did not answer. Start it with `chronos serve` (port 8000) and try again."
          : error.message}
      </p>
      {retry && (
        <button type="button" onClick={retry} className={cx(btn.secondary, "mt-3")}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid-field rounded-md border border-dashed border-rule-strong p-6 text-center">
      <p className="font-cond text-[17px] font-semibold">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-prose text-[14px] text-muted">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export const btn = {
  primary:
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-signal px-4 font-cond text-[15px] font-semibold text-signal-ink hover:bg-[#f6cf72] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
  secondary:
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-rule-strong bg-sheet-2 px-3.5 font-cond text-[15px] font-semibold text-ink hover:border-faint active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
  ghost:
    "inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 font-cond text-[14px] font-semibold text-muted hover:bg-sheet-2 hover:text-ink",
};

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState<"idle" | "ok" | "fail">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone("ok");
    } catch {
      setDone("fail");
    }
    window.setTimeout(() => setDone("idle"), 1800);
  };
  return (
    <button type="button" onClick={copy} className={btn.ghost}>
      <span aria-live="polite">{done === "ok" ? "Copied" : done === "fail" ? "Copy failed: select the text" : label}</span>
    </button>
  );
}

export function Field({ label, children, htmlFor, hint }: { label: string; children: ReactNode; htmlFor: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={htmlFor} className="tt-head">
        {label}
      </label>
      {children}
      {hint && <p className="text-[12px] text-faint">{hint}</p>}
    </div>
  );
}

export const inputCls =
  "min-h-10 w-full rounded-md border border-faint bg-ground px-2.5 text-[14px] text-ink placeholder:text-faint hover:border-muted";

/** Definition list in timetable form. */
export function KeyValues({ rows, className }: { rows: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cx("grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[14px]", className)}>
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="tt-head self-center">{k}</dt>
          <dd className="min-w-0 break-words text-ink num">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cx("font-mono text-[12.5px] break-all text-muted", className)}>{children}</code>;
}
