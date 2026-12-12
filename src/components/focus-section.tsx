// "Na co se zaměřit" on the stats page (variant A, cards). Server component: rows open with
// <details>, "Procvičit" is a link to the trainer with the set's sentences.
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/ink";
import { answersLabel, FOCUS_MIN_ANSWERS, type FocusExample, windowLabel } from "@/lib/focus";
import { budgetLabel } from "@/lib/focus-ai";
import type { FocusCard, FocusView } from "@/lib/server/focus";
import { situationName } from "@/lib/situations";
import { dayLabel } from "@/lib/stats";

type InputMode = "voice" | "text";

export function practiceHref(label: string, itemIds: string[], input: InputMode) {
  const q = new URLSearchParams({ practice: label, items: itemIds.join(","), input });
  return `/?${q.toString()}`;
}

/** `*by* Friday = …` → the key word in bold blue. */
function RuleLine({ text }: { text: string }) {
  return (
    <p>
      {text.split(/(\*[^*]+\*)/g).map((part, i) =>
        part.startsWith("*") && part.endsWith("*") && part.length > 2 ? (
          <b key={i} className="font-semibold text-accent">
            {part.slice(1, -1)}
          </b>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function Fix({ e }: { e: Pick<FocusExample, "span" | "correction"> }) {
  return (
    <>
      <span className="focus-strike text-muted">{e.span}</span>
      <span aria-hidden="true" className="mx-1.5 font-sans text-[13px] text-faint">
        →
      </span>
      <span className="sr-only"> oprava: </span>
      <b className="font-medium">{e.correction}</b>
    </>
  );
}

function PracticeLink({ href, children, plain }: { href: string; children: ReactNode; plain?: boolean }) {
  return plain ? (
    <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-[14px] font-semibold text-accent">
      {children}
      <Icon name="next" className="h-4 w-4" />
    </Link>
  ) : (
    <Link href={href} className="inline-flex h-9 flex-none items-center gap-1.5 rounded-full border-[1.5px] border-ink px-3.5 text-[14px] font-semibold">
      {children}
      <Icon name="next" className="h-4 w-4" />
    </Link>
  );
}

function Card({ card, n, input }: { card: FocusCard; n: number; input: InputMode }) {
  const [first, ...others] = card.examples;
  const rest = others.slice(0, 4); // a few more, not a list to study
  const rule = card.rule ?? (first?.explanation ? [first.explanation] : []);
  const practice = card.practiceIds.length > 0 ? practiceHref(card.title, card.practiceIds, input) : null;
  return (
    <li className="border-t border-ink pt-2.5" data-testid="focus-card">
      <div className="flex items-baseline gap-2">
        <span aria-hidden="true" className="w-3.5 flex-none font-serif text-[15px] font-medium text-faint">
          {n}
        </span>
        <h3 className="flex-1 font-serif text-[20px] leading-[1.2] font-medium">{card.title}</h3>
        <span className="text-[13px] text-muted tabular-nums" aria-label={`${card.count}×`}>
          {card.count}×
        </span>
      </div>
      {first && (
        <p className="mt-1.5 ml-[22px] font-serif text-[17px] leading-[1.45]">
          <Fix e={first} />
        </p>
      )}
      {rule.length > 0 && (
        <div data-testid="focus-rule" className={`mt-2 ml-[22px] rounded-[10px] bg-wash px-3 py-2 text-[13.5px] leading-[1.45] ${card.rule ? "" : "line-clamp-2"}`}>
          {rule.map((l, i) => (
            <RuleLine key={i} text={l} />
          ))}
        </div>
      )}
      <div className="relative mt-1.5 ml-[22px] min-h-11">
        {rest.length > 0 ? (
          <details className="group/more">
            <summary className="flex min-h-11 cursor-pointer list-none items-center pr-32 text-[13px] text-muted underline underline-offset-4 [&::-webkit-details-marker]:hidden">
              <span className="group-open/more:hidden">{rest.length === 1 ? "Další příklad" : `Další příklady (${rest.length})`}</span>
              <span className="hidden group-open/more:inline">Méně</span>
            </summary>
            <div className="focus-reveal flex flex-col gap-0.5 pb-1 font-serif text-[17px] leading-[1.45]">
              {rest.map((e) => (
                <p key={e.attemptId + e.span}>
                  <Fix e={e} />
                </p>
              ))}
            </div>
          </details>
        ) : null}
        {practice && (
          <div className="absolute top-0 right-0 flex h-11 items-center">
            <PracticeLink href={practice}>Procvičit</PracticeLink>
          </div>
        )}
      </div>
    </li>
  );
}

function Row({ title, right, children, testId }: { title: string; right: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <details className="group border-b border-line" data-testid={testId}>
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span className="flex-1 text-[15px]">{title}</span>
        <span className="text-[13px] text-muted">{right}</span>
        <Icon name="chev" className="h-[18px] w-[18px] text-faint transition-transform duration-200 group-open:rotate-90" />
      </summary>
      <div className="focus-reveal pb-3.5">{children}</div>
    </details>
  );
}

function Hair({ n, of }: { n: number; of: number }) {
  return (
    <div className="relative mt-3 h-[3px] bg-line-strong" role="img" aria-label={`${n} z ${of}`}>
      <s className="bar-grow absolute inset-y-0 left-0 bg-accent" style={{ width: `${Math.min(100, (n / of) * 100)}%` }} />
    </div>
  );
}

function Head({ meta }: { meta: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-0.5">
      <h2 className="font-serif text-[24px] leading-[1.15] font-medium whitespace-nowrap">Na co se zaměřit</h2>
      <span className="text-xs whitespace-nowrap text-muted" data-testid="focus-meta">
        {meta}
      </span>
    </div>
  );
}

export function FocusSection({ view, input }: { view: FocusView; input: InputMode }) {
  if (view.state !== "ready") {
    const n = view.state === "few" ? view.count : 0;
    return (
      <section className="anim-up mt-7" data-testid="focus" data-state="few">
        <Head meta={n ? `Zatím ${answersLabel(n)}` : "Zatím žádná odpověď"} />
        <p className="mt-3 text-[14px] leading-normal">
          Na co se zaměřit ukážu od {FOCUS_MIN_ANSWERS} ohodnocených odpovědí za posledních 7 dní, ať to nejsou náhody.
        </p>
        <Hair n={n} of={FOCUS_MIN_ANSWERS} />
        <p className="mt-1 text-[13px] text-muted">
          {n} z {FOCUS_MIN_ANSWERS}
        </p>
      </section>
    );
  }

  const { window: w, phrases, fixes, situations, summary } = view;
  const meta = `${w.idle ? windowLabel(w) : "Posledních 7 dní"} · ${answersLabel(w.attempts.length)}`;
  return (
    <section className="anim-up mt-7" data-testid="focus" data-state="ready" data-source={view.fromAi ? "ai" : "counted"}>
      <Head meta={meta} />
      {w.idle && <p className="mt-3 text-[14px] leading-normal">Posledních 7 dní jsi necvičil. Body jsou z tvého posledního týdne, pořád platí.</p>}
      {view.cards.length > 0 ? (
        <ol className="mt-3.5 flex flex-col gap-[22px]">
          {view.cards.map((c, i) => (
            <Card key={c.key} card={c} n={i + 1} input={input} />
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-[14px] text-muted">Žádná chyba se neopakovala aspoň dvakrát. Dobrá práce.</p>
      )}

      <div className="mt-[22px] border-t border-line">
        <Row title="Používáš, ale špatně" right={fixes.length ? String(fixes.length) : "nic"} testId="focus-fixes">
          {fixes.length === 0 ? (
            <p className="text-[13px] text-muted">Žádná oprava se v tomhle týdnu neopakovala.</p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {fixes.map((f) => (
                <li key={f.span + f.correction}>
                  <p className="flex items-baseline justify-between gap-3 font-serif text-[17px] leading-normal">
                    <span>
                      <Fix e={f} />
                    </span>
                    <span className="font-sans text-[13px] text-muted">{f.count}×</span>
                  </p>
                  {f.explanation && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted">{f.explanation}</p>}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row title="Vyhýbáš se" right={phrases.total ? `${phrases.used} z ${phrases.total}` : "–"} testId="focus-avoid">
          <p className="text-[13px] text-muted">
            Cílovou frázi věty jsi použil v {phrases.used} z {answersLabel(phrases.total)}.
            {phrases.avoided > 0 && ` Těžkou část jsi obešel ${phrases.avoided}×.`}
            {phrases.unused.length > 0 && " Nepoužil jsi třeba:"}
          </p>
          {phrases.unused.length > 0 && (
            <div className="mt-1.5 flex flex-col gap-1 font-serif text-[17px] leading-[1.4] italic">
              {phrases.unused.map((p) => (
                <span key={p.phrase}>{p.phrase}</span>
              ))}
            </div>
          )}
          {phrases.practiceIds.length > 0 && (
            <PracticeLink plain href={practiceHref("cílové fráze", phrases.practiceIds, input)}>
              Procvičit fráze
            </PracticeLink>
          )}
        </Row>
        <Row title="Slabší situace" right={situations.length ? String(situations.length) : "žádné"} testId="focus-situations">
          {situations.length === 0 ? (
            <p className="text-[13px] text-muted">Žádná situace není výrazně slabší než ostatní.</p>
          ) : (
            <>
              {situations.map((s) => (
                <div key={s.situation} className="mt-1.5 grid grid-cols-[1fr_80px_46px] items-center gap-2.5 text-[14px]">
                  <span className="min-w-0">{situationName(s.situation)}</span>
                  <i aria-hidden="true" className="relative block h-[3px] bg-line-strong">
                    <s className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${Math.round((s.passed / s.total) * 100)}%` }} />
                  </i>
                  <span className="text-right text-[13px] text-muted">
                    {s.passed} z {s.total}
                  </span>
                </div>
              ))}
              {situations[0].practiceIds.length > 0 && (
                <PracticeLink plain href={practiceHref(situationName(situations[0].situation), situations[0].practiceIds, input)}>
                  Procvičit {situationName(situations[0].situation)}
                </PracticeLink>
              )}
            </>
          )}
        </Row>
        <Row
          title="Shrnutí týdne"
          right={summary.state === "ready" ? dayLabel(summary.at) : summary.state === "writing" ? "píšu…" : "–"}
          testId="focus-summary"
        >
          {summary.state === "ready" ? (
            <>
              <div className="text-[14.5px] leading-[1.55]">
                <RuleLine text={summary.text} />
              </div>
              <p className="mt-1.5 text-xs text-faint">Shrnutí od AI · z odpovědí {windowLabel(w)}</p>
            </>
          ) : summary.state === "writing" ? (
            <p className="flex items-center gap-2.5 text-[14px] text-muted">
              <svg viewBox="0 0 90 12" aria-hidden="true" className="h-3 w-[90px]">
                <path d="M2 6H88" stroke="var(--color-line-strong)" strokeWidth="2" fill="none" strokeLinecap="round" />
                <path className="focus-wait" d="M30 6h22" stroke="var(--color-accent)" strokeWidth="3" fill="none" strokeLinecap="round" />
              </svg>
              Píšu shrnutí týdne… Uvidíš ho při příštím otevření.
            </p>
          ) : (
            <p className="text-[13px] text-muted">
              {
                {
                  budget: "Na shrnutí od AI tento měsíc nezbývá rozpočet.",
                  no_ai: "Shrnutí od AI teď není k dispozici.",
                  failed: "Shrnutí se nepovedlo napsat, zkusím to znovu později.",
                  later: "Shrnutí napíšu po dalších odpovědích.",
                }[summary.reason]
              }
            </p>
          )}
        </Row>
      </div>
      {view.budget && <BudgetNote budget={view.budget} fromAi={view.fromAi} lastAiAt={view.lastAiAt} />}
    </section>
  );
}

const monthDay = new Intl.DateTimeFormat("cs-CZ", { day: "numeric", month: "long", timeZone: "Europe/Prague" });

/** "Tipy od AI: 0,03 z 2 USD tento měsíc"; once spent, what that means for the cards and when it renews. */
function BudgetNote({ budget, fromAi, lastAiAt }: { budget: NonNullable<Extract<FocusView, { state: "ready" }>["budget"]>; fromAi: boolean; lastAiAt: Date | null }) {
  const amount = budgetLabel(budget.spentUsd, budget.limitUsd);
  if (!budget.exhausted) {
    return (
      <p className="mt-3 text-xs text-faint" data-testid="focus-budget">
        Tipy od AI: {amount} tento měsíc
      </p>
    );
  }
  return (
    <div className="mt-3 rounded-[10px] bg-wash px-3 py-2.5 text-[13px] leading-normal" data-testid="focus-budget" data-exhausted="">
      <p className="font-semibold">Rozpočet na tipy od AI je vyčerpaný ({amount} tento měsíc).</p>
      <p className="mt-0.5 text-muted">
        {fromAi && lastAiAt
          ? `Nové rozbory od AI se nedělají, karty jsou z posledního rozboru (${dayLabel(lastAiAt)}).`
          : "Karty teď běží bez AI: témata a pravidla jsou spočítané z hodnocení jednotlivých vět."}{" "}
        Rozpočet se obnoví {monthDay.format(budget.resetsAt)}.
      </p>
    </div>
  );
}
