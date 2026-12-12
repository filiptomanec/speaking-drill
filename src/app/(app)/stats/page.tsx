import type { Metadata } from "next";
import { Suspense } from "react";
import { Delta, RollingNumber } from "@/components/ink";
import { LogoutButton } from "@/components/logout-button";
import { SegmentedLinks } from "@/components/segmented";
import { WeekChart } from "@/components/week-chart";
import { dayLabel, ERROR_LABELS, formatPct, formatSeconds, topErrors, type WeekStat, weeklyStats } from "@/lib/stats";
import { daysAgo, loadStatAttempts } from "@/lib/server/stats-data";

export const metadata: Metadata = { title: "Statistiky · Speaking Drill" };

export default function StatsPage(props: PageProps<"/stats">) {
  return (
    <Suspense fallback={<p className="pt-16 font-serif text-xl text-muted">Načítám statistiky…</p>}>
      <Stats searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Stats({ searchParams }: { searchParams: PageProps<"/stats">["searchParams"] }) {
  const input = (await searchParams).input === "text" ? "text" : "voice";
  const attempts = await loadStatAttempts(9);
  const weeks = weeklyStats(attempts, input, 8);
  const cur = weeks[weeks.length - 1];
  const prev = weeks[weeks.length - 2];
  const since = daysAgo(28);
  const top = topErrors(
    attempts.filter((a) => a.input_mode === input),
    since,
    4,
  );
  const latencyLabel = input === "voice" ? "Do prvního slova" : "Do první klávesy";

  const diff = (a: number | null, b: number | null) => (a != null && b != null ? a - b : null);
  const ratePts = cur.rate != null && prev.rate != null ? Math.round(cur.rate * 100) - Math.round(prev.rate * 100) : null;
  const maxErr = Math.max(1, ...top.errors.map(([, n]) => n));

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

      <section className="anim-up mt-7">
        <p className="cap mb-2">Nejčastější chyby · 4 týdny</p>
        {top.errors.length === 0 ? (
          <p className="text-sm text-muted">Zatím nic k zobrazení.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {top.errors.map(([cat, n]) => (
              <li key={cat} className="flex items-center gap-2.5">
                <span className="w-[110px] flex-none font-serif text-[17px]">{ERROR_LABELS[cat] ?? cat}</span>
                <span className="min-w-0 flex-1">
                  <i aria-hidden="true" className="bar-grow block h-[3px] bg-ink" style={{ width: `${(n / maxErr) * 100}%` }} />
                </span>
                <span className="w-10 flex-none text-right text-[13px] text-muted">{n}×</span>
              </li>
            ))}
          </ul>
        )}
        {top.avoided > 0 && <p className="mt-2 text-[13px] text-muted">Obešel jsi těžkou část: {top.avoided}×</p>}
      </section>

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
