import type { Metadata } from "next";
import { after } from "next/server";
import { Suspense } from "react";
import { FocusSection } from "@/components/focus-section";
import { Delta, RollingNumber } from "@/components/ink";
import { LogoutButton } from "@/components/logout-button";
import { SegmentedLinks } from "@/components/segmented";
import { WeekChart } from "@/components/week-chart";
import { dayLabel, formatPct, formatSeconds, type WeekStat, weeklyStats } from "@/lib/stats";
import { loadConversations, loadFocus, loadMonologueRounds, loadStatAttempts } from "@/lib/server/stats-data";
import { situationName } from "@/lib/situations";
import { runFocusInsight } from "@/lib/server/focus";
import { fakesEnabled } from "@/lib/test-mode";

export const metadata: Metadata = { title: "Statistiky · Speaking Drill" };
// The AI rundown of "Na co se zaměřit" runs after the response (about 20–40 s).
export const maxDuration = 120;

export default function StatsPage(props: PageProps<"/stats">) {
  return (
    <Suspense fallback={<p className="pt-16 font-serif text-xl text-muted">Načítám statistiky…</p>}>
      <Stats searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Stats({ searchParams }: { searchParams: PageProps<"/stats">["searchParams"] }) {
  const params = await searchParams;
  const input = params.input === "text" ? "text" : "voice";
  // Local tests only: look at "Na co se zaměřit" as of a fixed moment (seeded history).
  const focusNow = fakesEnabled() && typeof params.now === "string" && !Number.isNaN(Date.parse(params.now)) ? new Date(params.now) : undefined;
  const attempts = await loadStatAttempts(9);
  const weeks = weeklyStats(attempts, input, 8);
  const cur = weeks[weeks.length - 1];
  const prev = weeks[weeks.length - 2];
  const latencyLabel = input === "voice" ? "Do prvního slova" : "Do první klávesy";

  const diff = (a: number | null, b: number | null) => (a != null && b != null ? a - b : null);
  const ratePts = cur.rate != null && prev.rate != null ? Math.round(cur.rate * 100) - Math.round(prev.rate * 100) : null;

  return (
    <div className="flex flex-col pt-5 sm:pt-12">
      <div className="anim-up flex items-center justify-between gap-4">
        <h1 className="font-serif text-[30px] leading-[1.1] sm:text-[44px]">Jak se zlepšuješ</h1>
        <SegmentedLinks
          label="Typ odpovědi"
          current={input === "voice" ? 0 : 1}
          links={[
            { href: "/stats", label: "Mluvení" },
            { href: "/stats?input=text", label: "Psaní" },
          ]}
        />
      </div>

      <section className="anim-up mt-5 grid gap-4 sm:mt-8 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:items-end sm:gap-12">
        <div>
          <div className="flex flex-wrap items-baseline gap-x-2.5">
            <span className="font-serif text-[76px] leading-none">{cur.rate != null ? <RollingNumber value={formatPct(cur.rate)} /> : "–"}</span>
            {cur.rate != null && <span className="font-serif text-[26px]">%</span>}
            <Delta change={ratePts} text={(v, up) => `o ${v} ${up ? "víc" : "míň"} než minule`} />
          </div>
          <p className="cap mt-1.5">Tento týden · nové věty správně a včas</p>
          <p className="mt-1 text-[13px] text-muted">
            {cur.newPassedOnTime} z {cur.newN}
            {prev.rate != null && ` · minulý týden ${formatPct(prev.rate)} %`}
          </p>
        </div>
        <WeekChart weeks={weeks} labels />
      </section>

      <Suspense fallback={<p className="mt-7 font-serif text-[24px] text-faint">Na co se zaměřit…</p>}>
        <Focus input={input} now={focusNow} />
      </Suspense>

      <section className="anim-up mt-6 grid grid-cols-3 gap-3.5">
        <Tile
          label={input === "voice" ? "Do 1. slova" : "Do 1. klávesy"}
          value={formatSeconds(cur.latencyMedian)}
          delta={<Delta change={diff(cur.latencyMedian, prev.latencyMedian)} lowerIsBetter text={(v) => formatSeconds(v).replace(" s", "")} />}
        />
        <Tile
          label="Čas na slovo"
          value={formatSeconds(cur.msPerWordMedian, 2)}
          delta={<Delta change={diff(cur.msPerWordMedian, prev.msPerWordMedian)} lowerIsBetter text={(v) => formatSeconds(v, 2).replace(" s", "")} />}
        />
        {input === "voice" ? (
          <Tile
            label="Tempo"
            value={cur.wpmMedian != null ? String(Math.round(cur.wpmMedian)) : "–"}
            delta={<Delta change={diff(cur.wpmMedian, prev.wpmMedian)} text={(v) => String(Math.round(v))} />}
          />
        ) : (
          <div />
        )}
      </section>
      <p className="mt-2 text-xs text-muted">Medián splněných odpovědí na nové věty · tempo ve slovech za minutu · šipka proti minulému týdnu</p>

      {input === "voice" && (
        <Suspense fallback={null}>
          <Monologue />
          <Conversations />
        </Suspense>
      )}

      <details className="group mt-7 border-y border-line">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[15px] [&::-webkit-details-marker]:hidden">
          Po týdnech
          <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
            ›
          </span>
        </summary>
        {/* Scrolls sideways on a phone; focusable so the keyboard can scroll it too. */}
        <div className="overflow-x-auto pb-3" tabIndex={0} role="region" aria-label="Tabulka po týdnech">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="text-muted">
              <tr className="border-b border-line-strong">
                <th className="py-2 font-medium">Týden</th>
                <th className="py-2 font-medium">Správně a včas (nové)</th>
                <th className="py-2 font-medium">{latencyLabel}</th>
                <th className="py-2 font-medium">Čas/slovo</th>
                {input === "voice" && <th className="py-2 font-medium">Tempo</th>}
              </tr>
            </thead>
            <tbody>
              {[...weeks].reverse().map((w) => (
                <tr key={w.key} className="border-b border-line">
                  <td className="py-2">{weekLabel(w)}</td>
                  <td className="py-2">
                    {w.rate != null ? `${formatPct(w.rate)} %` : "–"} <span className="text-muted">(n = {w.newN})</span>
                  </td>
                  <td className="py-2">
                    {formatSeconds(w.latencyMedian)} <span className="text-muted">(n = {w.latencyN})</span>
                  </td>
                  <td className="py-2">
                    {formatSeconds(w.msPerWordMedian, 2)} <span className="text-muted">(n = {w.msPerWordN})</span>
                  </td>
                  {input === "voice" && (
                    <td className="py-2">
                      {w.wpmMedian != null ? Math.round(w.wpmMedian) : "–"} <span className="text-muted">(n = {w.wpmN})</span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="mt-8 border-t border-line pt-4">
        <LogoutButton />
      </div>
    </div>
  );
}

async function Focus({ input, now }: { input: "voice" | "text"; now?: Date }) {
  const { view, refresh, now: at } = await loadFocus(input, now);
  if (refresh) after(() => runFocusInsight(input, at));
  return <FocusSection view={view} input={input} />;
}

/** "Třikrát rychleji": the first take of each round (a new topic) is the real progress. */
async function Monologue() {
  const rows = await loadMonologueRounds(8);
  if (!rows.length) return null;
  const n = (v: number | null) => (v == null ? "–" : String(Math.round(v)));
  return (
    <section className="anim-up mt-7">
      <p className="cap">Třikrát rychleji · slov za minutu</p>
      <ul className="mt-1.5">
        {rows.map((r) => (
          <li key={r.startedAt} className="flex items-baseline gap-3 border-b border-line py-2 text-[15px]">
            <span className="w-14 flex-none text-[13px] text-muted">{dayLabel(new Date(r.startedAt))}</span>
            <span className="min-w-0 flex-1 truncate text-muted" title={r.prompt}>
              {situationName(r.situation)}
            </span>
            <span className="flex-none tabular-nums">
              {n(r.firstWpm)} <span className="text-muted">→</span> {n(r.lastWpm)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">První → třetí pokus. Pokrok poznáš podle prvního pokusu: každé kolo je nové téma.</p>
    </section>
  );
}

async function Conversations() {
  const rows = await loadConversations(8);
  if (!rows.length) return null;
  const sec = (ms: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(1).replace(".", ",")} s`);
  return (
    <section className="anim-up mt-7">
      <p className="cap">Rozhovor · reakce a cíle</p>
      <ul className="mt-1.5">
        {rows.map((r) => (
          <li key={r.startedAt} className="flex items-baseline gap-3 border-b border-line py-2 text-[15px]">
            <span className="w-14 flex-none text-[13px] text-muted">{dayLabel(new Date(r.startedAt))}</span>
            <span className="min-w-0 flex-1 truncate text-muted" title={r.title}>
              {r.title.replace(/^.*? · /, "")}
            </span>
            <span className="flex-none tabular-nums">{sec(r.medianReactionMs)}</span>
            <span className="w-10 flex-none text-right text-[13px] text-muted tabular-nums">{r.goals ? `${r.goalsCovered}/${r.goals}` : ""}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">Reakce: medián od konce otázky po tvoje první slovo, méně je lépe. Vpravo kolik cílů rozhovoru jsi pokryl.</p>
    </section>
  );
}

function weekLabel(w: WeekStat) {
  return dayLabel(w.start);
}

function Tile({ label, value, delta }: { label: string; value: string; delta: React.ReactNode }) {
  return (
    <div className="border-t border-ink pt-2.5">
      <p className="cap">{label}</p>
      <p className="mt-1 flex flex-col gap-0.5 font-serif text-[24px] leading-[1.1]">
        {value}
        {delta}
      </p>
    </div>
  );
}
