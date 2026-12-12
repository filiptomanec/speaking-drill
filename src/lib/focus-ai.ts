// "Na co se zaměřit" – the AI part, without I/O: the input the model sees, how its answer is
// turned into cards (examples always from stored grades), the cost of a run and when to run.
import { z } from "zod";
import { type FocusAttempt, type FocusExample, type FocusTopic, type FocusWindow, norm, phraseUsage, weakSituations } from "./focus";
import { MODELS } from "./config";
import { situationName } from "./situations";

export const FOCUS_PROMPT_VERSION = "focus-v1";
/** Default budget when FOCUS_MONTHLY_BUDGET_USD is not set (or not a number). */
export const FOCUS_DEFAULT_BUDGET_USD = 2;
export function parseBudget(raw: string | undefined) {
  const n = Number(raw?.trim().replace(",", "."));
  return raw?.trim() && Number.isFinite(n) && n >= 0 ? n : FOCUS_DEFAULT_BUDGET_USD;
}
/**
 * Calendar-month budget for these calls (Europe/Prague month), from real token usage. The one
 * place it is set: env FOCUS_MONTHLY_BUDGET_USD (e.g. "5"); 0 turns the AI part off.
 */
export const FOCUS_MONTHLY_BUDGET_USD = parseBudget(process.env.FOCUS_MONTHLY_BUDGET_USD);
export const FOCUS_MAX_OUTPUT_TOKENS = 16000; // adaptive thinking counts against it
/** A new run needs this many new graded answers since the last one … */
export const FOCUS_REFRESH_ANSWERS = 20;
/** … and the last one older than this. */
export const FOCUS_REFRESH_AGE_MS = 24 * 3600_000;
/** A run still "pending" after this long is taken as dead. */
export const FOCUS_PENDING_STALE_MS = 10 * 60_000;
/** After a failed run, wait this long before trying again. */
export const FOCUS_RETRY_AFTER_FAIL_MS = 3600_000;

/** USD per million tokens [input, output]. Unknown models are priced like the dearest one. */
export const MODEL_PRICES: Record<string, [number, number]> = {
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
};
const DEAREST: [number, number] = [5, 25];

export type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

export function priceOf(model: string): [number, number] {
  return MODEL_PRICES[model] ?? MODEL_PRICES[model.replace(/-\d{8}$/, "")] ?? DEAREST;
}

export function costUsd(model: string, u: TokenUsage) {
  const [inp, out] = priceOf(model);
  const input = u.input_tokens + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1;
  return (input * inp + u.output_tokens * out) / 1_000_000;
}

/** The most one run can cost: its input (≈ 3 characters a token) and the full output budget. */
export function worstCaseCostUsd(promptChars: number, model: string = MODELS.grader) {
  const [inp, out] = priceOf(model);
  return ((promptChars / 3) * inp + FOCUS_MAX_OUTPUT_TOKENS * out) / 1_000_000;
}

/** "0,03 z 2 USD" */
export function budgetLabel(spent: number, limit: number) {
  const fmt = (n: number, min: number) => n.toLocaleString("cs-CZ", { minimumFractionDigits: min, maximumFractionDigits: 2 });
  return `${fmt(spent, 2)} z ${fmt(limit, 0)} USD`;
}

export const FocusAiSchema = z.object({
  topics: z.array(
    z.object({
      title: z.string(),
      rule: z.array(z.string()),
      /** References to mistakes in the input, e.g. "A12e2". */
      errors: z.array(z.string()),
      grammar_targets: z.array(z.string()),
      tags: z.array(z.string()),
    }),
  ),
  summary: z.string(),
});
export type FocusAiOutput = z.infer<typeof FocusAiSchema>;

export const FOCUS_SYSTEM_PROMPT = `Jsi lektor angličtiny. Dostaneš výpis odpovědí jednoho studenta (Čech, frontend vývojář, úroveň B1–B2) z tréninku angličtiny (mluvení nebo psaní) za jeden týden. U každé odpovědi jsou jeho chyby ve tvaru "co řekl" → "oprava" (kategorie, závažnost).

Úkol:
1. Spoj chyby do témat podle toho, co je za nimi stejného (např. "until tomorrow", "to the Friday" a "at Friday" → jedno téma "by × until"). Téma je jev, který se dá naučit, ne jedna věta.
2. Vyber nejvýš 3 nejdůležitější témata: časté, závažné a užitečné do práce. Téma potřebuje aspoň 2 chyby (jednu jen tehdy, když bránila porozumění).
3. Ke každému tématu:
   - title: česky, nejvýš 32 znaků, anglická slova nech anglicky (např. "by × until", "Členy a / an / the", "Chybí = is missing").
   - rule: 1–2 řádky, každý nejvýš 60 znaků. Obecné pravidlo, které platí i v jiných větách, ideálně jako kontrast "X = význam · Y = význam". Anglická klíčová slova obal hvězdičkami: "*by* Friday = nejpozději v pátek". Žádné příklady z jeho vět, žádné úvody.
   - errors: odkazy na jeho chyby, které k tématu patří, přesně jak jsou ve výpisu (např. "A12e2"). Nic si nevymýšlej.
   - grammar_targets a tags: čím se téma procvičí; jen hodnoty z přiložených seznamů, jinak prázdné pole.
4. summary: shrnutí týdne ve 3–5 krátkých větách česky, tykej. Co mu nejvíc utíká, čeho se vyhýbá (cílové fráze), které situace jsou slabší. Věcně, bez chvály a bez vaty.`;

export type FocusLists = { grammarTargets: string[]; tags: string[] };

/** One answer per line with its mistakes; cosmetic ones and answers without mistakes are left out. */
export function buildFocusInput(w: FocusWindow, lists: FocusLists) {
  const refs = new Map<string, { attempt: FocusAttempt; index: number }>();
  const lines: string[] = [];
  w.attempts.forEach((a, i) => {
    const errs = (a.grade?.errors ?? []).map((e, j) => ({ e, j })).filter(({ e }) => e.severity !== "cosmetic" && e.span.trim() && e.correction.trim());
    if (errs.length === 0) return;
    const id = `A${i + 1}`;
    const parts = errs.map(({ e, j }) => {
      refs.set(`${id}e${j + 1}`, { attempt: a, index: j });
      return `${id}e${j + 1}: "${e.span.trim()}" → "${e.correction.trim()}" (${e.category}, ${e.severity === "blocks_understanding" ? "brání porozumění" : "znatelná"})`;
    });
    lines.push(`${id} [${situationName(a.item.situation)}] zadání: ${a.item.prompt} | řekl: ${a.response_text.trim()} | ${parts.join(" | ")}`);
  });
  const phrases = phraseUsage(w, 5);
  const weak = weakSituations(w, 3);
  const passed = w.attempts.filter((a) => a.passed).length;
  const text = [
    `Odpovědí: ${w.attempts.length}, splněno: ${passed}. Obešel těžkou část: ${phrases.avoided}×.`,
    `Cílovou frázi věty použil v ${phrases.used} z ${phrases.total} odpovědí. Nepoužil třeba: ${phrases.unused.map((p) => `"${p.phrase}"`).join(", ") || "–"}.`,
    `Slabší situace: ${weak.map((s) => `${situationName(s.situation)} ${s.passed} z ${s.total}`).join(", ") || "žádná"}.`,
    "",
    "Chyby:",
    ...lines,
    "",
    `grammar_targets (vyber z): ${lists.grammarTargets.join(" | ")}`,
    `tags (vyber z): ${lists.tags.join(" | ")}`,
  ].join("\n");
  return { text, refs };
}

export type StoredFocusTopic = Omit<FocusTopic, "practice"> & { itemIds?: string[]; grammarTargets: string[]; tags: string[] };
export type FocusInsightResult = { topics: StoredFocusTopic[]; summary: string };

/** Cleans a rule line: plain text, `*key words*` kept, at most ~90 characters. */
function cleanLine(s: string) {
  const t = s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return t.length > 90 ? `${t.slice(0, 89).trimEnd()}…` : t;
}

/**
 * Turns the model's answer into cards. Examples come from the stored grades the references
 * point to; unknown references, lists and empty topics are dropped.
 */
export function resolveFocusOutput(out: FocusAiOutput, refs: Map<string, { attempt: FocusAttempt; index: number }>, lists: FocusLists): FocusInsightResult {
  const targets = new Map(lists.grammarTargets.map((t) => [norm(t), t]));
  const tags = new Map(lists.tags.map((t) => [norm(t), t]));
  const topics: StoredFocusTopic[] = [];
  for (const t of out.topics) {
    const found = [...new Set(t.errors.map((r) => r.trim().replace(/\s+/g, "")))]
      .map((r) => refs.get(r))
      .filter((x): x is { attempt: FocusAttempt; index: number } => !!x);
    if (found.length === 0) continue;
    const all: FocusExample[] = found.map(({ attempt, index }) => {
      const e = attempt.grade!.errors[index];
      return { attemptId: attempt.id, itemId: attempt.item.id, span: e.span.trim(), correction: e.correction.trim(), explanation: e.explanation_cs.trim(), category: e.category };
    });
    const freq = new Map<string, number>();
    for (const e of all) freq.set(`${norm(e.span)}→${norm(e.correction)}`, (freq.get(`${norm(e.span)}→${norm(e.correction)}`) ?? 0) + 1);
    const seen = new Set<string>();
    const examples = [...all]
      .sort((a, b) => (freq.get(`${norm(b.span)}→${norm(b.correction)}`) ?? 0) - (freq.get(`${norm(a.span)}→${norm(a.correction)}`) ?? 0))
      .filter((e) => {
        const k = `${norm(e.span)}→${norm(e.correction)}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    const rule = t.rule.map(cleanLine).filter(Boolean).slice(0, 2);
    topics.push({
      key: `ai:${topics.length}`,
      title: cleanLine(t.title).slice(0, 48) || "Téma",
      count: all.length,
      examples,
      rule: rule.length ? rule : null,
      itemIds: [...new Set([...examples, ...all].map((e) => e.itemId))],
      grammarTargets: t.grammar_targets.map((g) => targets.get(norm(g))).filter((g): g is string => !!g),
      tags: t.tags.map((g) => tags.get(norm(g))).filter((g): g is string => !!g),
    });
    if (topics.length === 3) break;
  }
  return { topics, summary: out.summary.replace(/\s+/g, " ").trim() };
}

export type InsightRow = { status: "pending" | "done" | "failed"; created_at: Date; total_answers: number };

/**
 * Whether opening the stats page should start a new run: enough answers in the window, nothing
 * running, no recent failure, and (if there is an earlier run) 20 new answers and a day since.
 */
export function focusRefreshDue(args: { rows: InsightRow[]; windowAnswers: number; totalAnswers: number; minAnswers: number; now: Date }) {
  const { rows, now } = args;
  if (args.windowAnswers < args.minAnswers) return false;
  const latest = [...rows].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  if (latest.some((r) => r.status === "pending" && now.getTime() - r.created_at.getTime() < FOCUS_PENDING_STALE_MS)) return false;
  const lastFail = latest.find((r) => r.status === "failed");
  if (lastFail && now.getTime() - lastFail.created_at.getTime() < FOCUS_RETRY_AFTER_FAIL_MS) return false;
  const lastDone = latest.find((r) => r.status === "done");
  if (!lastDone) return true;
  return args.totalAnswers - lastDone.total_answers >= FOCUS_REFRESH_ANSWERS && now.getTime() - lastDone.created_at.getTime() >= FOCUS_REFRESH_AGE_MS;
}
