import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-7 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-10 border-b border-ink pb-3">
          <span className="font-serif text-xl font-semibold">Speaking Drill</span>
        </div>
        <h1 className="font-serif text-4xl leading-tight font-medium">Přihlášení</h1>
        <p className="mt-2 mb-8 text-sm text-muted">Pošleme ti šestimístný kód na e-mail.</p>
        <LoginForm />
      </div>
    </main>
  );
}
