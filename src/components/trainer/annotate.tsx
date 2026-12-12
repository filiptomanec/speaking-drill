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
 * The learner's sentence with mistakes struck out. A short fix sits above its words as ruby
 * text, which reserves its own room in the line: nothing overlaps, even when lines wrap.
 */
export function AnnotatedText({ text, errors }: { text: string; errors: GradeError[] }) {
  if (!text.trim()) return <span className="text-muted italic">(nic)</span>;
  return (
    <>
      {segments(text, errors).map((s, i) => {
        if (!s.error) return <span key={i}>{s.text}</span>;
        const struck = <span className="text-muted line-through decoration-err decoration-2">{s.text}</span>;
        if (!isShortFix(s.error)) return <span key={i}>{struck}</span>;
        return (
          <ruby key={i} className="[ruby-align:center]">
            {struck}
            <rt className="pb-0.5 font-sans text-[0.62em] leading-none font-semibold text-err">{s.error.correction.trim()}</rt>
          </ruby>
        );
      })}
    </>
  );
}
