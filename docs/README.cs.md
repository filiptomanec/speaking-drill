# Speaking Drill

Osobní PWA pro trénink mluvené angličtiny: rychlá odpověď na otázku a bleskový překlad české pracovní věty. Anglický přehled je v [README](../README.md), tady je podrobná dokumentace.

- Stack:
  - Next.js 16 (App Router, Cache Components)
  - Neon Postgres + Drizzle
  - Claude API (hodnocení, obsah)
  - Deepgram Nova-3 (přepis)

## Jak probíhá trénink

Vzhled „Tah perem“: papír, inkoust a jedna modrá. Hýbe se jen inkoust: čára dole, přeškrtnutí, podtržení a značka verdiktu.

- **Spodní zóna je na všech obrazovkách tréninku stejná:** jedno slovo stavu („Poslouchej…“, „Mluv“, „Hodnotím…“, „Teď ty“, „Sedí“), inkoustová čára a jedno velké tlačítko. Čára ukazuje, co se děje: při čtení po ní běží tečka, při nahrávání kreslí hlas, při hodnocení se posouvá čárkovaná, po úspěchu udělá oblouk, při potížích se zlomí. Tlačítko mění tvar (přeskočit, zastavit, čekat, nahrát, dál). Když přejde na další větu samo, ukazuje to kruh odpočtu kolem tlačítka.
- **Hlavička:** zavřít, průběh po větách (každý dílek si nese výsledek dané věty), zbývající čas, zvuk.
- **Po odpovědi** se výchozí zpětná vazba vejde na jednu obrazovku telefonu. Obsahuje:
  - původní větu nebo otázku drobným písmem;
  - kreslenou značku a verdikt (Splněno / Nesplněno, případně okrové „pomalu“) a nejvýš jeden krátký řádek, když nesedí význam;
  - jeho větu s nejvýš dvěma přeškrtnutými chybami (krátká oprava je nad slovem, dlouhou ukáže až cílová věta);
  - jednu cílovou větu „Řekni to takhle“, která se při přehrávání podtrhává;
  - „Podrobnosti“ vlevo od hlavního tlačítka.

  Tip „Zapamatuj si“, vysvětlení chyb, idiomatičtější verze, příklad kolegy, čísla o rychlosti, „Nesouhlasím“ a „Tohle jsem neřekl“ jsou v panelu „Podrobnosti“ (na telefonu vyjede zespodu).
- **Hlasový režim:** aplikace cílovou větu přečte, pípne a sama nahraje zopakování, které po krátké pauze ukončí. Po povedeném zopakování přejde asi za 1 s na další větu, po dvou nepovedených nabídne pokračovat.
- **Hlavní odpověď** se ukončuje vždy ručně, protože pauzy na přemýšlení se měří.
- **Správná a přirozená odpověď:** zopakování odpadá a další věta přijde sama asi za 2,5 s. Jakákoli interakce automatický přechod zastaví.
- **Mezerník** (a Enter mimo psaní) je všude hlavní akce.
- **Animace** nikdy nezdržují: nic nečeká, až doběhnou, a do měření času nezasahují. Při zapnutém „omezit pohyb“ v systému se nic nekreslí ani nesouvá, vše se jen krátce objeví.
- **Zvuky** generuje Web Audio:
  - signál „mluv“;
  - cvaknutí při konci nahrávky;
  - tři tóny verdiktu;
  - potvrzení zopakování;
  - akord na konci session.

  Vypínač je v hlavičce cvičení a pod „Zvuk a automatika“ na úvodní obrazovce, kde jde vypnout i automatické čtení a nahrávání. Vypíná všechny zvuky i vibrace. Délka signálu se do latence nepočítá.
- **Shrnutí** ukazuje skóre, řádek značek po větách a srovnání s minulou session stejného druhu (šipka ukazuje skutečný směr, zelená znamená zlepšení).

## Co musíš nastavit sám

Všechno patří **jen** do server env, nikdy s prefixem `NEXT_PUBLIC_`:

| Proměnná | Co to je | Kde ji vzít |
|---|---|---|
| `APP_PASSWORD` | heslo pro přihlášení do aplikace | vymysli si ho (dlouhé, nikde jinde nepoužité) |
| `ANTHROPIC_API_KEY` | hodnocení a generování vět | platform.claude.com → API keys, ideálně ve vlastním workspace (viz níže) |
| `DEEPGRAM_API_KEY` | přepis řeči | console.deepgram.com → API Keys |
| `DATABASE_URL` | Postgres (Neon nebo lokální) | connection string z Neonu |
| `SESSION_SECRET` | podpis přihlašovací cookie | `openssl rand -hex 32` |

1. **Lokálně:** zkopíruj `.env.example` do `.env.local` a vyplň. Soubor `.env.local` je v `.gitignore`.
2. **Na Vercelu:**
   - Otevři Project `english-training-app` → Settings → Environment Variables.
   - Přidej proměnné pro Production (a Preview, pokud chceš).
   - Pak udělej Redeploy, nebo pushni commit.

   Případně z terminálu:

   ```bash
   npx vercel env add APP_PASSWORD production
   ```

Změna `APP_PASSWORD` odhlásí všechna zařízení.

### Claude bez placení navíc (kredity k Max/Ultra)

Webová aplikace nemůže oficiálně běžet na předplatném claude.ai, potřebuje API klíč. Předplatné Max a Ultra ale dává měsíční API kredity:

- Max: 100 USD měsíčně.
- Ultra: 200 USD měsíčně.
- Pro je nemá.

Postup:

1. **Aktivuj kredity:**
   - claude.ai → Settings → Billing → sekce **API credits**.
   - Vyber Console organizaci a potvrď podmínky.
   - Kredity se objeví na platform.claude.com/spending/billing jako „Promotional credits“.
   - Propadají na konci každého fakturačního období.
2. **Vytvoř workspace a klíč:**
   - Na platform.claude.com vytvoř workspace, třeba `speaking-drill`.
   - Nastav mu **spend limit** pod výši kreditů.
   - V tomto workspace vytvoř API klíč.
3. **Bez kreditů se nic nestrhne z karty.** Když kredity dojdou, API vrací chybu, dokud nedokoupíš kredity nebo nezapneš auto-reload. Obojí nech vypnuté.

## Obsah (~300 vět)

V DB je teď 20 ručně napsaných vět (`content/seed.json`). Když máš `ANTHROPIC_API_KEY` v `.env.local`, spusť generování přes Batch API:

```bash
pnpm content:generate --total 300 --rounds 5
```

- Pro náhled bez zápisu přidej `--dry-run`.
- Každé kolo čeká na dokončení batche, obvykle pár minut.
- Věty se ukládají do DB i do `content/generated.jsonl`.
- Po každém kole skript vypíše tokeny a cenu z `usage`. Před kolem, které by mohlo přesáhnout rozpočet, skončí (`--max-usd`, výchozí 10).

## Databáze

- Neon projekt `english-training-app` (Frankfurt, free tarif).
- Schéma je v `src/db/schema.ts`.

Po změně schématu:

```bash
pnpm db:generate
```

```bash
pnpm db:migrate
```

Úvodní věty:

```bash
pnpm content:seed
```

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

- `GRADER=mock` v `.env.local` zapne falešného hodnotitele a přepis, aby šlo zkoušet UI bez klíčů. Na Vercelu a pod `NODE_ENV=production` se ignoruje.
- Modely a verze promptů jsou v `src/lib/config.ts`. U každého pokusu se ukládá model, verze promptu i surová odpověď.
- Denní limit hodnocení je 300 (`DAILY_GRADE_LIMIT`), denní limit přepisů nahrávek 600 (`DAILY_TRANSCRIBE_LIMIT`). Obojí počítá od půlnoci UTC.
- Přihlášení:
  - httpOnly cookie podepsaná HMAC na 180 dní, ověřuje ji `src/proxy.ts` i každá API routa.
  - Po 5 špatných pokusech z jedné IP adresy za 15 minut se přihlášení z ní na chvíli zablokuje. Pojistka pro všechny adresy dohromady je 200 pokusů.

## Testy

Testy nikdy nesahají na produkční data. Používají databázi PGlite v paměti (skutečné migrace a 20 úvodních vět), falešného hodnotitele a falešný přepis. Heslo a `SESSION_SECRET` si pro každý běh vygenerují samy.

```bash
pnpm test
```

Spustí unit, komponentové a integrační testy (Vitest).

```bash
pnpm test:e2e
```

Playwright: aplikaci sestaví do `.next-e2e` (nekoliduje s `pnpm dev`) a spustí ji proti PGlite serveru z `tests/e2e/db-server.mts`. Projekty:

- desktop Chromium 1280 px s falešným mikrofonem, který přehrává `tests/fixtures/answer.wav`;
- iPhone 15 ve WebKitu, jen textové průchody.

Falešné služby zapíná jen `E2E_FAKES=1` s lokální `DATABASE_URL` a mimo Vercel (`src/lib/test-mode.ts`).

```bash
pnpm test:live
```

Skutečný Claude a Deepgram s klíči z `.env.local`. Bez klíčů se testy přeskočí. Obsahuje:

- hodnoticí sadu 26 označených odpovědí; výsledek se zapíše do `test-results/grader-eval.json`;
- druhý názor;
- přepis WAV nahrávek;
- dvě generované věty (do databáze nezapisuje nic).

Testy se platí z kreditů API, celkem jde o desítky centů.

```bash
pnpm test:smoke
```

Kouřový test produkce po nasazení na adrese ze `SMOKE_URL` (bez ní se přeskočí). Přihlášení a jedna skutečně hodnocená věta proběhnou, jen když je v prostředí `SMOKE_PASSWORD` nebo `APP_PASSWORD`. Session se pak smaže přímo v databázi, takže ve statistikách nic nezůstane.

CI (GitHub Actions, `.github/workflows/ci.yml`) při každém pushi spouští typecheck, lint, testy, build a e2e, všechno offline bez tajných klíčů.
