"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};
const todayText = () =>
  new Intl.DateTimeFormat("cs-CZ", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

/** Client-only date (empty on the server, so the static shell stays cacheable). */
export function Today() {
  const text = useSyncExternalStore(noopSubscribe, todayText, () => "");
  return <span className="ml-auto text-xs text-muted sm:text-sm">{text}</span>;
}
