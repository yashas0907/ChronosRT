import type { ReactNode } from "react";

/**
 * Minimal Markdown renderer for ChronosRT's own reports: headings, paragraphs,
 * bullet lists, pipe tables, fenced code, **bold** and `code`. It never injects
 * HTML, so report text cannot execute anything.
 */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={`${key}b${i++}`} className="font-semibold text-ink">{t.slice(2, -2)}</strong>);
    else out.push(<code key={`${key}c${i++}`} className="rounded-sm bg-ground px-1 font-mono text-[0.88em] text-ink">{t.slice(1, -1)}</code>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `m${k++}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;
      blocks.push(<pre key={key} className="my-3 overflow-x-auto rounded-md bg-ground p-3 font-mono text-[12.5px] text-muted">{body.join("\n")}</pre>);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const lvl = h[1].length;
      const cls = lvl === 1 ? "mt-2 mb-3 text-[26px] font-bold" : lvl === 2 ? "mt-6 mb-2 border-b border-rule pb-1 text-[20px] font-semibold" : "mt-4 mb-1.5 text-[16px] font-semibold";
      const Tag = (`h${Math.min(lvl + 1, 6)}`) as "h2";
      blocks.push(<Tag key={key} className={`font-cond ${cls}`}>{inline(h[2], key)}</Tag>);
      i++;
      continue;
    }
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={key} className="my-3 overflow-x-auto rounded-md border border-rule">
          <table className="w-full text-[13.5px]">
            <thead className="bg-sheet-2">
              <tr>{head.map((c, j) => <th key={j} scope="col" className="tt-head px-3 py-1.5 text-left">{inline(c, `${key}h${j}`)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-t border-rule">
                  {r.map((c, j) => <td key={j} className="px-3 py-1.5 text-muted">{inline(c, `${key}r${ri}c${j}`)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ""));
      blocks.push(
        <ul key={key} className="my-2 list-disc space-y-1 pl-5 text-muted marker:text-faint">
          {items.map((t, j) => <li key={j}>{inline(t, `${key}l${j}`)}</li>)}
        </ul>,
      );
      continue;
    }
    if (line.startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) q.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(<blockquote key={key} className="my-3 border-l-2 border-caution pl-3 text-muted">{inline(q.join(" "), key)}</blockquote>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*[-*]\s|\||>)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    blocks.push(<p key={key} className="my-2 text-muted">{inline(para.join(" "), key)}</p>);
  }
  return <div className="max-w-none text-[14.5px] leading-relaxed">{blocks}</div>;
}
