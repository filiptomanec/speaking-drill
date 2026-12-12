import type { CSSProperties } from "react";
import type { GradeError } from "@/lib/types";

export const CATEGORY_CS: Record<string, string> = {
  article: "člen",
  tense: "čas",
  preposition: "předložka",
  word_order: "slovosled",
  agreement: "shoda",
  wrong_word: "špatné slovo",
  collocation: "kolokace",
  czechism: "čechismus",
  missing_word: "chybějící slovo",
  other: "jiné",
};

export const SEVERITY_CS: Record<string, string> = {
  blocks_understanding: "brání porozumění",
  noticeable: "slyšitelná",
  cosmetic: "kosmetická",
};

const SEVERITY_ORDER = { blocks_understanding: 0, noticeable: 1, cosmetic: 2 } as const;

export function sortErrors(errors: GradeError[]) {
  return [...errors].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

type Segment = { text: string; error?: GradeError };

function segments(text: string, errors: GradeError[]): Segment[] {
  const lower = text.toLowerCase();
  const marks: { start: number; end: number; error: GradeError }[] = [];
  for (const e of errors) {
    const span = e.span.trim();
    if (!span) continue;
    let from = 0;
    while (from <= lower.length) {
      const idx = lower.indexOf(span.toLowerCase(), from);
      if (idx === -1) break;
      const end = idx + span.length;
      if (!marks.some((m) => idx < m.end && end > m.start)) {
        marks.push({ start: idx, end, error: e });
        break;
      }
      from = idx + 1;
    }
  }
  marks.sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) out.push({ text: text.slice(pos, m.start) });
    out.push({ text: text.slice(m.start, m.end), error: m.error });
    pos = m.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/**
 * A fix short enough to write above the struck-out words on a phone. Longer ones are only
 * struck out: "Řekni to takhle" shows the whole sentence anyway.
 */
export function isShortFix(e: GradeError) {
  const c = e.correction.trim();
  return !!c && words(c) <= 3 && c.length <= 24 && words(e.span) <= 4;
}

/**
 * The learner's sentence with mistakes struck out. The strike is drawn from the left (the
 * second mistake 300 ms after the first); a short fix sits above its words as ruby text, which
 * reserves its own room in the line: nothing overlaps, even when lines wrap.
 */
export function AnnotatedText({ text, errors }: { text: string; errors: GradeError[] }) {
  if (!text.trim()) return <span className="text-muted italic">(nic)</span>;
  let k = 0;
  return (
    <>
      {segments(text, errors).map((s, i) => {
        if (!s.error) return <span key={i}>{s.text}</span>;
        const n = k++;
        const timing = { "--strike-at": `${550 + n * 300}ms`, "--fix-at": `${750 + n * 300}ms` } as CSSProperties;
        const short = isShortFix(s.error);
        const struck = (
          <span data-struck className={`strike [box-decoration-break:clone] ${short ? "whitespace-nowrap" : ""}`} style={timing}>
            <span className="sr-only">přeškrtnuto: </span>
            {s.text}
          </span>
        );
        if (!short) return <span key={i}>{struck}</span>;
        return (
          <ruby key={i} className="[ruby-align:center]">
            {struck}
            <rt className="strike-fix pb-0.5 font-sans text-[0.62em] leading-none font-semibold text-err" style={timing}>
              {s.error.correction.trim()}
            </rt>
          </ruby>
        );
      })}
    </>
  );
}
