"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Sent when "Trénink" is tapped on the training page itself: the trainer closes a mode's start screen. */
export const TRAINER_HOME_EVENT = "trainer:home";

const goHome = (href: string, path: string) => {
  if (href === "/" && path === "/") window.dispatchEvent(new Event(TRAINER_HOME_EVENT));
};

const LINKS = [
  { href: "/", label: "Trénink" },
  { href: "/stats", label: "Statistiky" },
];

export function TopNav() {
  const path = usePathname();
  return (
    <nav className="hidden items-baseline gap-8 sm:flex" aria-label="Hlavní navigace">
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            onClick={() => goHome(l.href, path)}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "text-sm font-semibold text-ink underline underline-offset-[5px]"
                : "text-sm text-muted hover:text-ink"
            }
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav() {
  const path = usePathname();
  return (
    <nav
      className="pb-safe fixed inset-x-0 bottom-0 z-10 flex justify-center gap-10 border-t border-line bg-paper/95 pt-3 backdrop-blur sm:hidden"
      aria-label="Hlavní navigace"
    >
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            onClick={() => goHome(l.href, path)}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 items-center px-2 text-sm ${
              active ? "font-semibold text-ink underline underline-offset-4" : "text-muted"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
