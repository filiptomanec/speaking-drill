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

/** The learner's sentence with corrections written above the struck-out words. */
export function AnnotatedText({ text, errors }: { text: string; errors: GradeError[] }) {
  if (!text.trim()) return <span className="text-muted italic">(nic)</span>;
  return (
    <>
      {segments(text, errors).map((s, i) =>
        s.error ? (
          <span key={i} className="relative inline-block">
            <span className="text-muted line-through decoration-err decoration-2">{s.text}</span>
            <span className="absolute -top-[1.05em] left-0 font-sans text-[0.68em] leading-none font-semibold whitespace-nowrap text-err">
              {s.error.correction}
            </span>
          </span>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}

function norm(w: string) {
  return w.toLowerCase().replace(/[^a-z0-9']/g, "");
}

/** Corrected sentence with the words that changed in bold (token LCS). */
export function DiffText({ original, corrected }: { original: string; corrected: string }) {
  const a = original.split(/\s+/).filter(Boolean).map(norm);
  const bWords = corrected.split(/\s+/).filter(Boolean);
  const b = bWords.map(norm);
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const keep = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      keep.add(j);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return (
    <>
      {bWords.map((w, k) => (
        <span key={k}>
          {k > 0 ? " " : ""}
          {keep.has(k) ? w : <b className="font-semibold text-accent">{w}</b>}
        </span>
      ))}
    </>
  );
}
