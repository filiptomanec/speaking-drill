import type { Metadata } from "next";
import { PairCode } from "./pair-code";

export const metadata: Metadata = { title: "Přihlásit další zařízení · Speaking Drill" };

export default function PairPage() {
  return (
    <div className="max-w-md pt-10 sm:pt-16">
      <h1 className="font-serif text-[36px] leading-tight sm:text-[48px]">Přihlásit další zařízení</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        Vytvoř kód a zadej ho na přihlašovací obrazovce druhého zařízení, třeba v aplikaci na ploše iPhonu. Kód platí 10
        minut a jde použít jen jednou.
      </p>
      <PairCode />
    </div>
  );
}
