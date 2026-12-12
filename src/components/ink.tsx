// Variant A "Tah perem": the small drawn pieces shared by the drill, the summary and the stats.
// No hooks here, so server components (stats) can use them too. Motion lives in globals.css.

import type { CSSProperties, ReactNode } from "react";

// --- icons: 24 × 24 stroke paths, round ends ---------------------------------------------

const PATHS = {
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  speaker: (
    <>
      <path d="M4 10v4h3l5 4V6L7 10H4z" />
      <path d="M16 9.2a4 4 0 010 5.6" />
      <path d="M18.6 6.6a8 8 0 010 10.8" />
    </>
  ),
  mute: (
    <>
      <path d="M4 10v4h3l5 4V6L7 10H4z" />
      <path d="M16.5 9.5l4 5M20.5 9.5l-4 5" />
    </>
  ),
  skip: (
    <>
      <path d="M6 5.5l9 6.5-9 6.5v-13z" />
      <path d="M18 5.5v13" />
    </>
  ),
  chev: <path d="M9 6l6 6-6 6" />,
  back: <path d="M15 6l-6 6 6 6" />,
  next: <path d="M5 12h14M13 6l6 6-6 6" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "h-6 w-6" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`flex-none ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name]}
    </svg>
  );
}

// --- the ink line -------------------------------------------------------------------------

export type LineShape = "calm" | "reading" | "recording" | "waiting" | "done" | "trouble";

/** Two identical 342-unit periods, so the scrolling wave loops without a seam. */
export const WAVE_PATH = (() => {
  const pts: string[] = [];
  for (let x = 0; x <= 684; x += 6) {
    const p = (x % 342) / 342;
    const env = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * p * 3)) * (0.6 + 0.4 * Math.sin(Math.PI * p));
    const y = 28 + Math.sin((x / 342) * Math.PI * 2 * 9) * 20 * env;
    pts.push(`${x} ${y.toFixed(1)}`);
  }
  return "M" + pts.join("L");
})();

/**
 * One line, one shape per state. While recording, the wave's height follows the microphone
 * level (0–1). While the app reads aloud, the dot runs once over `readMs` when the length is
 * known, otherwise it loops.
 */
export function InkLine({ shape, level = 0, readMs, className = "" }: { shape: LineShape; level?: number; readMs?: number; className?: string }) {
  const style = (readMs ? { "--read-ms": `${readMs}ms`, "--read-count": 1 } : undefined) as CSSProperties | undefined;
  return (
    <svg
      viewBox="0 0 342 56"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-shape={shape}
      data-testid="ink-line"
      className={`inkl ${className}`}
      style={style}
    >
      <path className="flat" d="M0 28H342" />
      <g className="amp" style={{ transform: `scaleY(${(0.25 + 0.85 * Math.min(1, Math.max(0, level))).toFixed(3)})` }}>
        <g className="wv">
          <path className="wave" d={WAVE_PATH} />
        </g>
      </g>
      <path className="head" d="M0 28h.01" />
      <path className="dash" d="M0 28h36" />
    </svg>
  );
}

// --- the main drill button ------------------------------------------------------------------

export type ButtonForm = "skip" | "stop" | "wait" | "record" | "next" | "off";

const FORM_STYLE: Record<ButtonForm, string> = {
  skip: "border-ink bg-paper text-ink",
  record: "border-ink bg-paper text-accent",
  stop: "border-accent bg-accent text-white",
  wait: "border-line-strong bg-paper text-muted",
  next: "border-ink bg-ink text-white",
  off: "border-line-strong bg-paper text-faint",
};

/**
 * A 68 px circle in the same place in every state. `ringMs` draws the countdown of the
 * automatic move around the "next" form (left out when nothing moves on by itself).
 */
export function MainButton(props: {
  form: ButtonForm;
  label: string;
  onClick?: () => void;
  ringMs?: number | null;
  ringKey?: string | number;
  size?: "lg" | "md";
  type?: "button" | "submit";
}) {
  const { form, ringMs } = props;
  const disabled = form === "wait" || form === "off";
  const glyph = (f: ButtonForm[], child: ReactNode) => (
    <span className="mb-glyph" data-on={f.includes(form) || undefined}>
      {child}
    </span>
  );
  return (
    <button
      type={props.type ?? "button"}
      data-primary
      data-form={form}
      aria-label={props.label}
      onClick={props.onClick}
      disabled={disabled}
      className={`relative flex flex-none items-center justify-center rounded-full border-[1.5px] transition-colors duration-200 ${
        props.size === "md" ? "h-14 w-14" : "h-[68px] w-[68px]"
      } ${FORM_STYLE[form]}`}
    >
      {ringMs != null && form === "next" && (
        <svg
          key={props.ringKey}
          viewBox="0 0 82 82"
          aria-hidden="true"
          data-testid="countdown-ring"
          className="mb-ring pointer-events-none absolute -inset-[7px] -rotate-90"
          style={{ "--ring-ms": `${ringMs}ms` } as CSSProperties}
        >
          <circle pathLength={1} cx="41" cy="41" r="39.5" />
        </svg>
      )}
      {glyph(["skip"], <Icon name="skip" />)}
      {glyph(["stop"], <span className="block h-[18px] w-[18px] rounded-[4px] bg-current" />)}
      {glyph(
        ["wait"],
        <span className="mb-dots flex gap-[5px]">
          <i />
          <i />
          <i />
        </span>,
      )}
      {glyph(["record"], <span className="block h-[18px] w-[18px] rounded-full bg-accent" />)}
      {glyph(["next", "off"], <Icon name="next" />)}
    </button>
  );
}

// --- verdict mark ---------------------------------------------------------------------------

export type Outcome = "ok" | "slow" | "fail" | "excluded";

const GLYPH: Record<Exclude<Outcome, "excluded">, string> = {
  ok: "M9.5 16.5l4.5 4.5 8.5-9.5",
  slow: "M16 9.5V16l4.5 2.8",
  fail: "M11 11l10 10M21 11L11 21",
};
const MARK_COLOR: Record<Outcome, string> = { ok: "stroke-ok", slow: "stroke-slow", fail: "stroke-err", excluded: "stroke-line-strong" };

/** A circle with a tick, clock hands or a cross: the three verdicts differ in shape, not only colour. */
export function VerdictMark(props: { kind: Outcome; size?: number; draw?: boolean; delayMs?: number; fast?: boolean }) {
  const { kind, size = 32 } = props;
  const style = {
    width: size,
    height: size,
    "--vm-delay": `${props.delayMs ?? 0}ms`,
    ...(props.fast ? { "--vc-ms": "0.25s", "--vp-ms": "0.2s", "--vp-after": "0s" } : {}),
  } as CSSProperties;
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" data-mark={kind} data-draw={props.draw || undefined} className={`vmark ${MARK_COLOR[kind]}`} style={style}>
      <circle className="vc" pathLength={1} cx="16" cy="16" r="14" strokeDasharray={kind === "excluded" ? "0.04 0.04" : undefined} />
      {kind !== "excluded" && <path className="vp" pathLength={1} d={GLYPH[kind]} />}
    </svg>
  );
}

export function outcomeOf(passed: boolean | null | undefined, onTime: boolean | null | undefined): Outcome | null {
  if (passed == null) return null;
  return !passed ? "fail" : onTime === false ? "slow" : "ok";
}

// --- progress -------------------------------------------------------------------------------

export type Segment = "todo" | Outcome | "current";

const SEGMENT_STYLE: Record<Outcome | "todo", string> = {
  todo: "bg-line-strong",
  excluded: "bg-line-strong",
  ok: "bg-ink",
  slow: "bg-[repeating-linear-gradient(90deg,var(--color-ink)_0_4px,transparent_4px_7px)]",
  fail: "bg-err",
};
const CURRENT_STYLE: Record<Outcome | "none", string> = {
  none: "bg-accent",
  ok: "bg-ok",
  slow: "bg-[repeating-linear-gradient(90deg,var(--color-slow)_0_4px,transparent_4px_7px)]",
  fail: "bg-err",
  excluded: "bg-line-strong",
};

/**
 * One 3 px segment per sentence; the current one is drawn from the left on arrival and on the
 * verdict. Finished sentences can be opened (`onPick`): each gets a 44 px tall invisible button
 * over its segment. The one being looked at (`viewing`) is drawn taller.
 */
export function Progress({
  done,
  current,
  index,
  total,
  pickable = [],
  onPick,
  viewing,
}: {
  done: (Outcome | null)[];
  current: Outcome | null;
  index: number;
  total: number;
  pickable?: number[];
  onPick?: (i: number) => void;
  viewing?: number | null;
}) {
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <div role="img" aria-label={`Věta ${index + 1} z ${total}`} className="flex flex-1 items-center gap-[3px]">
        {Array.from({ length: total }, (_, i) =>
          i === index ? (
            <i
              key={`cur-${index}-${current ?? "none"}`}
              data-seg={current ? `current-${current}` : "current"}
              className={`anim-grow h-[3px] flex-1 ${CURRENT_STYLE[current ?? "none"]}`}
            />
          ) : (
            <i
              key={i}
              data-seg={i < index ? (done[i] ?? "todo") : "todo"}
              data-viewing={i === viewing || undefined}
              className={`flex-1 transition-[height] ${i === viewing ? "h-[7px]" : "h-[3px]"} ${SEGMENT_STYLE[i < index ? (done[i] ?? "todo") : "todo"]}`}
            />
          ),
        )}
      </div>
      {onPick && pickable.length > 0 && (
        <div className="absolute inset-x-0 top-1/2 flex h-11 -translate-y-1/2 gap-[3px]">
          {Array.from({ length: total }, (_, i) =>
            pickable.includes(i) && i !== viewing ? (
              <button key={i} type="button" aria-label={`Prohlédnout větu ${i + 1}`} onClick={() => onPick(i)} className="flex-1" />
            ) : (
              <span key={i} aria-hidden="true" className="flex-1" />
            ),
          )}
        </div>
      )}
    </div>
  );
}

// --- numbers --------------------------------------------------------------------------------

/** Each digit scrolls into place past its three predecessors; screen readers get the value. */
export function RollingNumber({ value }: { value: string }) {
  return (
    <span aria-label={value} role="img" className="inline-block">
      {value.split("").map((ch, i) => {
        if (!/\d/.test(ch))
          return (
            <span key={i} aria-hidden="true">
              {ch}
            </span>
          );
        const d = Number(ch);
        return (
          <span key={i} className="odo" aria-hidden="true">
            <span>
              {[3, 2, 1, 0].map((k) => (
                <b key={k}>{(d - k + 10) % 10}</b>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/**
 * A change with an arrow in its real direction. Green when it is an improvement, grey when not
 * (the drill does not punish); nothing when there is no change or nothing to compare with.
 */
export function Delta({
  change,
  lowerIsBetter = false,
  text,
}: {
  change: number | null | undefined;
  lowerIsBetter?: boolean;
  /** The size of the change in words; `up` says which way it went. */
  text: (abs: number, up: boolean) => string;
}) {
  if (change == null || !Number.isFinite(change) || text(Math.abs(change), change > 0) === text(0, change > 0)) return null;
  const better = lowerIsBetter ? change < 0 : change > 0;
  return (
    <span
      data-delta={better ? "better" : "worse"}
      className={`inline-flex items-center gap-0.5 font-sans text-[13px] font-semibold ${better ? "text-ok" : "text-muted"}`}
    >
      <Icon name={change > 0 ? "up" : "down"} className="h-4 w-4" />
      {text(Math.abs(change), change > 0)}
    </span>
  );
}
