"use client";

export function LogoutButton() {
  return (
    <button
      type="button"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.replace("/login");
      }}
      className="min-h-11 text-sm text-muted underline underline-offset-4"
    >
      Odhlásit se
    </button>
  );
}
