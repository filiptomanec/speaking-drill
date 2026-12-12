import Link from "next/link";
import { Suspense } from "react";
import { Trainer } from "@/components/trainer/trainer";
import { formatPct, weeklyStats } from "@/lib/stats";
import { loadHomeData, loadStatAttempts } from "@/lib/server/stats-data";

export default function HomePage() {
  return (
    <Suspense fallback={<Trainer />}>
      <HomeWithData />
    </Suspense>
  );
}

async function HomeWithData() {
  const [home, attempts] = await Promise.all([loadHomeData(), loadStatAttempts(2)]);
  const weeks = weeklyStats(attempts, "voice", 2);
  const thisWeek = weeks[weeks.length - 1];
  const prevWeek = weeks[weeks.length - 2];
  const last = home.lastSession as
    | { started_at: string; mode: string; summary: { attempts?: number; passedOnTime?: number } | null }
    | null;

  return (
    <Trainer
      dueByMode={home.dueByMode}
      aside={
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
          {last?.summary && (
            <div className="border-t border-line pt-4">
              <p className="cap">Poslední session</p>
              <p className="mt-1 font-serif text-xl">
                {last.summary.passedOnTime ?? 0} z {last.summary.attempts ?? 0} správně a včas
              </p>
              <p className="text-sm text-muted">{last.mode === "translation" ? "Bleskový překlad" : "Rychlá odpověď"}</p>
            </div>
          )}
          <div className="border-t border-line pt-4 text-sm text-muted">
            {home.itemCount} vět v databázi ·{" "}
            <Link href="/stats" className="text-accent underline underline-offset-4">
              statistiky
            </Link>
          </div>
        </div>
      }
    />
  );
}
