import Link from "next/link";
import { Suspense } from "react";
import { Trainer } from "@/components/trainer/trainer";
import { formatPct, weeklyStats } from "@/lib/stats";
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
  return (
    <Trainer
      duePromise={due}
      aside={
        <Suspense fallback={null}>
          <HomeAside homePromise={home} />
        </Suspense>
      }
    />
  );
}

async function HomeAside({ homePromise }: { homePromise: Promise<HomeData> }) {
  const [home, attempts] = await Promise.all([homePromise, loadStatAttempts(2)]);
  const weeks = weeklyStats(attempts, "voice", 2);
  const thisWeek = weeks[weeks.length - 1];
  const prevWeek = weeks[weeks.length - 2];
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
    <div className="flex flex-col gap-8">
      <div>
        <p className="cap">Tento týden · nové věty · mluvení</p>
        <p className="mt-2 font-serif text-[56px] leading-none">
          {formatPct(thisWeek?.rate ?? null)}
          {thisWeek?.rate != null && <span className="text-2xl text-muted"> %</span>}
        </p>
        <p className="mt-2 text-sm text-muted">
          správně a včas · n = {thisWeek?.newN ?? 0}
          {prevWeek?.rate != null && ` · minule ${formatPct(prevWeek.rate)} %`}
        </p>
      </div>
      {s && (
        <div className="border-t border-line pt-4">
          <p className="cap">Poslední session{lastNew ? " · nové věty" : ""}</p>
          <p className="mt-1 font-serif text-xl">
            {lastNew ? (s.newPassedOnTime ?? 0) : (s.passedOnTime ?? 0)} z {lastNew ? s.newItems : (s.attempts ?? 0)} správně
            a včas
          </p>
          <p className="text-sm text-muted">{last?.mode === "translation" ? "Bleskový překlad" : "Rychlá odpověď"}</p>
        </div>
      )}
      <div className="border-t border-line pt-4 text-sm text-muted">
        {home.itemCount} vět v databázi ·{" "}
        <Link href="/stats" className="text-accent underline underline-offset-4">
          statistiky
        </Link>
      </div>
    </div>
  );
}
