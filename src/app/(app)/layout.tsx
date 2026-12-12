import { AppVersion } from "@/components/app-version";
import { BottomNav, TopNav } from "@/components/nav";
import { Today } from "@/components/today";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="pt-safe mx-auto flex w-full max-w-6xl items-baseline gap-8 border-b border-ink px-6 pb-3 sm:px-14 sm:pt-6">
        <span className="font-serif text-xl font-semibold sm:text-[22px]">Speaking Drill</span>
        <TopNav />
        <Today />
      </header>
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 pb-28 sm:px-14 sm:pb-12">
        {children}
        <AppVersion />
      </div>
      <BottomNav />
    </div>
  );
}
