import Link from "next/link";
import { Suspense } from "react";
import { Delta } from "@/components/ink";
import { Trainer } from "@/components/trainer/trainer";
import { WeekChart } from "@/components/week-chart";
import { formatPct, type WeekStat, weeklyStats } from "@/lib/stats";
import { loadHomeData, loadStatAttempts } from "@/lib/server/stats-data";

type HomeData = Awaited<ReturnType<typeof loadHomeData>>;

/**
 * The trainer stays mounted from the first paint: only the data parts suspend.
 * (A Suspense boundary with an interactive <Trainer/> fallback would swap in a new
 * instance when the data arrives and drop the user's choices or a start in flight.)
 */
export default function HomePage() {
  const home = loadHomeData();
  // The due count is a hint; an error here must not break the trainer.
  const due = home.then(
    (h) => h.dueByMode,
    () => ({}),
  );
  const weeks = loadStatAttempts(9).then((a) => weeklyStats(a, "voice", 8));
  return (
    <Trainer
      duePromise={due}
      weekStrip={
        <Suspense fallback={null}>
          <WeekStrip weeksPromise={weeks} />
        </Suspense>
      }
      aside={
        <Suspense fallback={null}>
          <HomeAside homePromise={home} weeksPromise={weeks} />
        </Suspense>
      }
    />
  );
}

/** Change of the weekly rate in percentage points (null without two weeks to compare). */
function points(weeks: WeekStat[]) {
  const cur = weeks[weeks.length - 1];
  const prev = weeks[weeks.length - 2];
  return cur?.rate != null && prev?.rate != null ? Math.round(cur.rate * 100) - Math.round(prev.rate * 100) : null;
}

async function WeekStrip({ weeksPromise }: { weeksPromise: Promise<WeekStat[]> }) {
  const weeks = await weeksPromise.catch(() => null);
  const cur = weeks?.[weeks.length - 1];
  if (!weeks || cur?.rate == null) return null;
  return (
    <div className="anim-up mt-5 flex items-baseline gap-2.5 border-y border-line py-3">
      <span className="font-serif text-[34px] leading-none">{formatPct(cur.rate)} %</span>
      <span className="text-[13px] text-muted">tento týden správně a včas</span>
      <span className="ml-auto">
        <Delta change={points(weeks)} text={(v) => String(v)} />
      </span>
    </div>
  );
}

async function HomeAside({ homePromise, weeksPromise }: { homePromise: Promise<HomeData>; weeksPromise: Promise<WeekStat[]> }) {
  const [home, weeks] = await Promise.all([homePromise, weeksPromise]);
  const thisWeek = weeks[weeks.length - 1];
  const last = home.lastSession as
    | {
        started_at: Date;
        mode: string;
        summary: { attempts?: number; passedOnTime?: number; newItems?: number; newPassedOnTime?: number } | null;
      }
    | null;
  const s = last?.summary;
  const lastNew = s?.newItems ? s.newItems > 0 : false;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="cap">Tento týden · nové věty · mluvení</p>
        <p className="mt-2 font-serif text-[64px] leading-none">
          {formatPct(thisWeek?.rate ?? null)}
          {thisWeek?.rate != null && <span className="text-2xl text-muted"> %</span>}
        </p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          <span>správně a včas · n = {thisWeek?.newN ?? 0}</span>
          <Delta change={points(weeks)} text={(v, up) => `o ${v} ${v === 1 ? "bod" : v < 5 ? "body" : "bodů"} ${up ? "víc" : "míň"} než minule`} />
        </p>
      </div>
      <WeekChart weeks={weeks} />
      {s && (
        <div className="border-t border-line pt-3.5">
          <p className="cap">Poslední session{lastNew ? " · nové věty" : ""}</p>
          <p className="mt-1 font-serif text-xl">
            {lastNew ? (s.newPassedOnTime ?? 0) : (s.passedOnTime ?? 0)} z {lastNew ? s.newItems : (s.attempts ?? 0)} správně a včas
          </p>
          <p className="text-sm text-muted">{last?.mode === "translation" ? "Bleskový překlad" : "Rychlá odpověď"}</p>
        </div>
      )}
      <div className="border-t border-line pt-3.5 text-sm text-muted">
        {home.itemCount} vět v databázi ·{" "}
        <Link href="/stats" className="text-accent underline underline-offset-4">
          statistiky
        </Link>
      </div>
    </div>
  );
}
