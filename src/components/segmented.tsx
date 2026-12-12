"use client";

import Link from "next/link";
import { type KeyboardEvent, useRef } from "react";

/**
 * One pattern for every choice of a few values: an ink thumb slides to the chosen one.
 * A radio group: arrow keys move the choice (and the focus).
 */
export function Segmented<T extends string | number>(props: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  /** xs: the compact one inside a line of text (148 × 32 px, a 44 px touch target). */
  size?: "md" | "sm" | "xs";
  disabled?: boolean;
  labelledBy?: string;
}) {
  const { options, value } = props;
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step || props.disabled) return;
    e.preventDefault();
    const next = (idx + step + options.length) % options.length;
    props.onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={props.labelledBy ? undefined : props.label}
      aria-labelledby={props.labelledBy}
      onKeyDown={onKey}
      aria-disabled={props.disabled || undefined}
      className={`relative grid rounded-full border border-line-strong p-[3px] transition-opacity ${
        props.size === "xs" ? "h-8 w-[148px] flex-none" : props.size === "sm" ? "h-10" : "h-12"
      } ${props.disabled ? "opacity-45" : ""}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden="true"
        className="seg-thumb absolute top-[3px] bottom-[3px] left-[3px] rounded-full bg-ink"
        style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${idx * 100}%)` }}
      />
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === idx}
          tabIndex={i === idx ? 0 : -1}
          disabled={props.disabled}
          onClick={() => props.onChange(o.value)}
          className={`seg-opt relative z-[1] rounded-full px-1 text-center font-medium whitespace-nowrap ${props.size === "sm" || props.size === "xs" ? "text-[13px]" : "text-[15px]"} ${
            props.size === "xs" ? "before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-['']" : ""
          } ${i === idx ? "text-white" : "text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The same look for navigation between pages (Mluvení / Psaní in the stats). */
export function SegmentedLinks({ label, links, current }: { label: string; links: { href: string; label: string }[]; current: number }) {
  return (
    <nav aria-label={label} className="relative grid h-10 w-[170px] flex-none rounded-full border border-line-strong p-[3px]" style={{ gridTemplateColumns: `repeat(${links.length}, minmax(0, 1fr))` }}>
      <span
        aria-hidden="true"
        className="seg-thumb absolute top-[3px] bottom-[3px] left-[3px] rounded-full bg-ink"
        style={{ width: `calc((100% - 6px) / ${links.length})`, transform: `translateX(${current * 100}%)` }}
      />
      {links.map((l, i) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={i === current ? "page" : undefined}
          className={`seg-opt relative z-[1] flex items-center justify-center rounded-full text-[13px] font-medium ${i === current ? "text-white" : "text-ink"}`}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
