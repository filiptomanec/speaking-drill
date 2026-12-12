// Eight weeks of "správně a včas" as one ink line drawn from the left (home side panel, stats).
import { dayLabel, type WeekStat } from "@/lib/stats";

export function WeekChart({ weeks, labels = false }: { weeks: WeekStat[]; labels?: boolean }) {
  const W = 342;
  const H = labels ? 142 : 120;
  const plotH = 120;
  const x = (i: number) => 6 + (weeks.length === 1 ? (W - 12) / 2 : (i * (W - 12)) / (weeks.length - 1));
  const y = (r: number) => plotH - 8 - r * (plotH - 20);
  const segments: string[][] = [];
  let cur: string[] = [];
  weeks.forEach((w, i) => {
    if (w.rate == null) {
      if (cur.length) segments.push(cur);
      cur = [];
      return;
    }
    cur.push(`${x(i).toFixed(1)},${y(w.rate).toFixed(1)}`);
  });
  if (cur.length) segments.push(cur);
  const last = weeks.length - 1;
  const lastRate = weeks[last]?.rate;
  const known = weeks.filter((w) => w.rate != null);
  const label =
    known.length > 0
      ? `Podíl správně a včas po týdnech, nové věty: ${known.map((w) => `${dayLabel(w.start)} ${Math.round((w.rate ?? 0) * 100)} %`).join(", ")}`
      : "Podíl správně a včas po týdnech: zatím bez dat";
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="block h-auto w-full overflow-visible">
      <line x1="0" y1={plotH - 1} x2={W} y2={plotH - 1} stroke="var(--color-line-strong)" />
      <line x1="0" y1={y(0.5)} x2={W} y2={y(0.5)} stroke="var(--color-line)" strokeDasharray="2 5" />
      {segments.map((pts, i) =>
        pts.length > 1 ? (
          <polyline
            key={i}
            className="chart-line"
            pathLength={1}
            points={pts.join(" ")}
            fill="none"
            stroke="var(--color-accent)"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null,
      )}
      {weeks.map((w, i) =>
        w.rate != null && i !== last ? <circle key={w.key} cx={x(i)} cy={y(w.rate)} r="2.5" fill="var(--color-accent)" /> : null,
      )}
      {lastRate != null && <circle className="chart-point" cx={x(last)} cy={y(lastRate)} r="5" fill="var(--color-accent)" />}
      {labels &&
        weeks.map((w, i) =>
          i % 2 === last % 2 ? (
            <text key={w.key} x={x(i)} y={H - 4} textAnchor="middle" fontSize="10" fill="var(--color-muted)">
              {i === last ? "teď" : dayLabel(w.start)}
            </text>
          ) : null,
        )}
    </svg>
  );
}
