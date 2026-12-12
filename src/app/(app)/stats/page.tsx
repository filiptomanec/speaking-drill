import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { dayLabel, ERROR_LABELS, formatPct, formatSeconds, topErrors, type WeekStat, weeklyStats } from "@/lib/stats";
import { daysAgo, loadStatAttempts } from "@/lib/server/stats-data";
import { LogoutButton } from "@/components/logout-button";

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

  return (
    <div className="flex flex-col gap-10 pt-8 sm:pt-12">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="font-serif text-[36px] leading-tight sm:text-[48px]">Jak se zlepšuješ</h1>
        <nav className="flex items-center gap-3 text-sm" aria-label="Typ odpovědi">
          <Link
            href="/stats"
            aria-current={input === "voice" ? "page" : undefined}
            className={`min-h-11 content-center ${input === "voice" ? "font-semibold underline decoration-2 underline-offset-4" : "text-muted"}`}
          >
            Mluvení
          </Link>
          <span className="text-faint">/</span>
          <Link
            href="/stats?input=text"
            aria-current={input === "text" ? "page" : undefined}
            className={`min-h-11 content-center ${input === "text" ? "font-semibold underline decoration-2 underline-offset-4" : "text-muted"}`}
          >
            Psaní
          </Link>
        </nav>
      </div>

      <section className="grid gap-10 sm:grid-cols-[1fr_1.4fr] sm:gap-14">
        <div>
          <p className="cap">Tento týden · nové věty</p>
          <p className="mt-2 font-serif text-[72px] leading-none sm:text-[96px]">
            {formatPct(cur.rate)}
            {cur.rate != null && <span className="text-3xl text-muted"> %</span>}
          </p>
          <p className="mt-3 text-sm text-muted">
            správně a včas · {cur.newPassedOnTime} z {cur.newN}
            {prev.rate != null && ` · minulý týden ${formatPct(prev.rate)} % (n = ${prev.newN})`}
          </p>
          <p className="mt-4 max-w-sm text-[13px] leading-relaxed text-muted">
            Počítají se jen věty, které vidíš poprvé. Opakované věty by číslo uměle zvedaly.
          </p>
        </div>
        <RateChart weeks={weeks} />
      </section>

      <section className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        <Tile
          label={`${latencyLabel} · rychlá odpověď`}
          value={formatSeconds(cur.latencyMedian)}
          n={cur.latencyN}
          prev={prev.latencyN ? formatSeconds(prev.latencyMedian) : null}
          hint="medián, splněné nové věty"
        />
        <Tile
          label="Čas na slovo · překlad"
          value={formatSeconds(cur.msPerWordMedian, 2)}
          n={cur.msPerWordN}
          prev={prev.msPerWordN ? formatSeconds(prev.msPerWordMedian, 2) : null}
          hint="celkový čas / slova v referenci"
        />
        {input === "voice" ? (
          <Tile
            label="Tempo"
            value={cur.wpmMedian != null ? `${Math.round(cur.wpmMedian)} sl./min` : "–"}
            n={cur.wpmN}
            prev={prev.wpmN && prev.wpmMedian != null ? `${Math.round(prev.wpmMedian)} sl./min` : null}
            hint="medián, splněné nové věty"
          />
        ) : (
          <div />
        )}
      </section>

      <section>
        <p className="cap mb-2">Nejčastější chyby · posledních 28 dní</p>
        {top.errors.length === 0 ? (
          <p className="text-sm text-muted">Zatím nic k zobrazení.</p>
        ) : (
          <ul>
            {top.errors.map(([cat, n]) => (
              <li key={cat} className="flex items-baseline justify-between border-b border-line py-2.5">
                <span className="font-serif text-lg">{ERROR_LABELS[cat] ?? cat}</span>
                <span className="text-sm text-muted">{n}×</span>
              </li>
            ))}
          </ul>
        )}
        {top.avoided > 0 && (
          <p className="mt-2 text-[13px] text-muted">Obešel jsi těžkou část: {top.avoided}×</p>
        )}
      </section>

      {/* Scrolls sideways on a phone; focusable so the keyboard can scroll it too. */}
      <section className="overflow-x-auto" tabIndex={0} aria-labelledby="weeks-heading">
        <p id="weeks-heading" className="cap mb-2">
          Po týdnech
        </p>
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
      </section>
      <div className="border-t border-line pt-4">
        <LogoutButton />
      </div>
    </div>
  );
}

function weekLabel(w: WeekStat) {
  return dayLabel(w.start);
}

function Tile({ label, value, n, prev, hint }: { label: string; value: string; n: number; prev: string | null; hint: string }) {
  return (
    <div className="border-t border-ink pt-3">
      <p className="cap">{label}</p>
      <p className="mt-2 font-serif text-[36px] leading-none">{value}</p>
      <p className="mt-2 text-xs text-muted">
        n = {n}
        {prev && ` · minule ${prev}`} · {hint}
      </p>
    </div>
  );
}

function RateChart({ weeks }: { weeks: WeekStat[] }) {
  const W = 560;
  const H = 220;
  const pad = { l: 36, r: 12, t: 16, b: 40 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const x = (i: number) => pad.l + (weeks.length === 1 ? iw / 2 : (i / (weeks.length - 1)) * iw);
  const y = (r: number) => pad.t + (1 - r) * ih;
  const pts = weeks.map((w, i) => (w.rate == null ? null : { x: x(i), y: y(w.rate), w }));
  const segments: string[] = [];
  let cur = "";
  for (const p of pts) {
    if (!p) {
      if (cur) segments.push(cur);
      cur = "";
      continue;
    }
    cur += `${cur ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }
  if (cur) segments.push(cur);

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Podíl správně a včas po týdnech, nové věty">
        {[0, 0.5, 1].map((g) => (
          <g key={g}>
            <line x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} stroke="var(--color-line)" />
            <text x={pad.l - 8} y={y(g) + 4} textAnchor="end" fontSize="11" fill="var(--color-muted)">
              {g * 100}
            </text>
          </g>
        ))}
        {segments.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="var(--color-accent)" strokeWidth="2" />
        ))}
        {pts.map((p, i) =>
          p ? (
            <circle key={i} cx={p.x} cy={p.y} r={i === pts.length - 1 ? 5 : 3.5} fill="var(--color-accent)" />
          ) : null,
        )}
        {weeks.map((w, i) => (
          <g key={w.key}>
            <text x={x(i)} y={H - 22} textAnchor="middle" fontSize="11" fill="var(--color-muted)">
              {weekLabel(w)}
            </text>
            <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--color-faint)">
              n={w.newN}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="mt-1 text-xs text-muted">% správně a včas, nové věty, po týdnech (týden začíná pondělím)</figcaption>
    </figure>
  );
}
