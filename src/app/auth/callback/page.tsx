import { Callback } from "./callback";

export default function AuthCallbackPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-7 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-10 border-b border-ink pb-3">
          <span className="font-serif text-xl font-semibold">Speaking Drill</span>
        </div>
        <Callback />
      </div>
    </main>
  );
}
