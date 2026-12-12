# Speaking Drill

Osobní PWA pro trénink mluvené angličtiny: rychlá odpověď na otázku a bleskový překlad české pracovní věty.

- Produkce: https://english-training-app-two.vercel.app (přístup jen pro e-mail v `ALLOWED_EMAIL`)
- Stack: Next.js 16 (App Router, Cache Components) · Supabase (Postgres, Auth) · Claude (hodnocení, obsah) · Deepgram Nova-3 (přepis)

## Klíče, které musíš doplnit

Aplikace potřebuje dva klíče. Patří **jen** do server env, nikdy s prefixem `NEXT_PUBLIC_`:

| Proměnná | Kde ji vzít |
|---|---|
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |
| `DEEPGRAM_API_KEY` | console.deepgram.com → API Keys |

1. Lokálně je vlož do `.env.local` (řádky už tam jsou připravené, soubor je v `.gitignore`).
2. Na Vercelu: Project `english-training-app` → Settings → Environment Variables. Přidej obě proměnné pro Production, Preview i Development a pak udělej Redeploy, nebo pushni commit.

   Případně z terminálu:

   ```bash
   npx vercel env add ANTHROPIC_API_KEY production
   ```

## Obsah (~300 vět)

V DB je teď 20 ručně napsaných vět (`content/seed.json`). Když máš `ANTHROPIC_API_KEY` v `.env.local`, spusť generování přes Batch API:

```bash
pnpm content:generate --total 300 --rounds 5
```

Pro náhled bez zápisu přidej `--dry-run`. Každé kolo čeká na dokončení batche (obvykle pár minut). Věty se ukládají do DB i do `content/generated.jsonl`.

## Přihlášení

- **Počítač / Safari:** zadáš e-mail a přijde odkaz.
  - Free tarif Supabase s výchozím e-mailovým serverem nedovolí vlastní šablonu, takže e-mail obsahuje odkaz, ne kód.
  - Výchozí server pošle jen pár e-mailů za hodinu.
- **Aplikace na ploše iPhonu** má jiné cookies než Safari:
  1. Přihlas se v Safari.
  2. Otevři **Statistiky → Přihlásit další zařízení**.
  3. Šestimístný kód zadej na přihlašovací obrazovce aplikace.

  Kód platí 10 minut, jde použít jednou a dovolí 5 pokusů.

## Vývoj

```bash
pnpm dev
```

```bash
pnpm typecheck
```

```bash
pnpm lint
```

- `GRADER=mock` v `.env.local` zapne falešného hodnotitele, aby šlo zkoušet UI bez klíče. V produkci se ignoruje.
- Modely a verze promptů jsou v `src/lib/config.ts`. U každého pokusu se ukládá model, verze promptu i surová odpověď.
- Denní limit hodnocení je 300 (`DAILY_GRADE_LIMIT`).
- Cron `/api/cron/keepalive` běží denně, aby se Supabase free projekt neuspal.
