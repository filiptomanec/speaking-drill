<div align="center">

# Speaking Drill

[![CI](https://github.com/filiptomanec/english-training-app/actions/workflows/ci.yml/badge.svg)](https://github.com/filiptomanec/english-training-app/actions/workflows/ci.yml)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs)
![React 19](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Claude](https://img.shields.io/badge/Claude-grading-d97757?logo=anthropic&logoColor=white)

<img src="docs/images/hero.png" alt="Speaking Drill on a MacBook and an iPhone: a graded answer with two corrections and the sentence to say instead" width="100%">

</div>

## What it is

Speaking Drill is a personal PWA for practising the English you actually need at work: standups, code reviews, estimates, incidents and job interviews. It's built for a Czech developer, so the interface and the explanations are in Czech, and the sentences are about everyday work in a software team.

Every session is a series of short drills:

- **Flash translation**: a Czech sentence from work appears, and you say it in English.
- **Quick answer**: a colleague asks you a question, and you answer it in a few sentences.

You answer **by voice** (Deepgram transcribes it) or **by typing**. Claude grades the answer for meaning, grammar and naturalness. You then get one sentence to say instead, and you repeat it until it sounds right.

## Highlights

- **Feedback that fits on one phone screen.** You get the verdict, at most two crossed-out mistakes with their corrections, and a single sentence to say instead. Explanations, a more idiomatic version and speed numbers wait under *Details*.
- **Fluency is measured as well as correctness.** The app tracks how long you take to start speaking, how fast you speak, your pauses and your filler words. A correct answer that comes too slowly is marked as slow and doesn't count toward your weekly score.
- **Hands-free voice mode.** The app reads the target sentence aloud, beeps, records your repeat, notices when you stop talking and moves on to the next sentence.
- **Focus on your own mistakes.** Every week the stats page groups your errors into three cards (for example articles, prepositions, tenses). Each card shows real examples from your answers and a button that starts practice on exactly those sentences.
- **Missed sentences come back.** Sentences you got wrong are repeated in later sessions until you get them right.
- **You can push back on the grade.** *I disagree* asks a stronger model for a second opinion, and *I didn't say that* excludes an answer the transcription got wrong.
- **The design gets out of the way.** The look is paper, ink and one blue, with ink-line animations that never make you wait. Space is the main action everywhere, and the app respects *reduce motion*.

<table>
  <tr>
    <td align="center"><img src="docs/images/iphone-home.png" width="240" alt="Session setup: length, mode and voice or text"><br><sub>Pick a length and a mode</sub></td>
    <td align="center"><img src="docs/images/iphone-drill-question.png" width="240" alt="A Czech work sentence to translate"><br><sub>Say it in English</sub></td>
    <td align="center"><img src="docs/images/iphone-drill-feedback.png" width="240" alt="Graded answer with corrections"><br><sub>See what to say instead</sub></td>
  </tr>
</table>

## Tech stack

| | |
|---|---|
| App | Next.js 16 (App Router, Cache Components), React 19, Tailwind CSS 4, installable PWA |
| Data | Postgres on Neon, Drizzle ORM and migrations |
| AI | Claude grades answers, gives second opinions and generates the sentence set (Batch API). Deepgram Nova-3 transcribes speech |
| Auth | Single user: a password and an HMAC-signed httpOnly cookie, with per-IP rate limiting |
| Tests | Vitest (unit, component, integration), Playwright (desktop Chromium and iPhone WebKit), axe accessibility checks |
| Hosting | Vercel (Frankfurt) |

## Try it locally in a minute, with no accounts

The test setup includes an in-memory Postgres with the real migrations and 20 sample sentences, plus a fake grader and fake transcription. You can run the whole app on it with no API keys:

```bash
pnpm install
```

```bash
pnpm exec tsx tests/e2e/db-server.mts
```

In a second terminal:

```bash
DATABASE_URL=postgres://postgres@127.0.0.1:54329/postgres E2E_FAKES=1 APP_PASSWORD=demo SESSION_SECRET=$(openssl rand -hex 32) pnpm dev
```

Open <http://localhost:3000> and sign in with `demo`. The fakes switch on only with a database on localhost and never on Vercel.

## Run it for real

1. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL`, `SESSION_SECRET`, `APP_PASSWORD`, `ANTHROPIC_API_KEY` and `DEEPGRAM_API_KEY`.
2. Create the schema and load the starter sentences:

   ```bash
   pnpm db:migrate && pnpm content:seed
   ```

3. Optionally, generate a full set of about 300 sentences with Claude. The script has a budget cap and a dry-run mode:

   ```bash
   pnpm content:generate --total 300 --rounds 5
   ```

4. Start the app with `pnpm dev`, or deploy to Vercel with the same environment variables.

The models, prompt versions and daily limits are in [`src/lib/config.ts`](src/lib/config.ts). Every attempt stores the model, the prompt version and the raw grader response.

## Tests

```bash
pnpm test        # unit, component and integration tests (Vitest, in-memory Postgres)
pnpm test:e2e    # Playwright: desktop Chromium with a fake microphone, plus iPhone WebKit
pnpm test:live   # real Claude and Deepgram: grader evaluation set, transcription (needs keys)
```

CI runs typecheck, lint, the tests, the build and the end-to-end tests on every push, fully offline and with no secrets.

## Project layout

```
src/app/            routes: training, stats, login, API (sessions, attempts, tts, transcribe)
src/components/     the trainer (drill, feedback, summary), ink animations, charts
src/lib/grading/    grading prompt, Claude grader, fake grader
src/lib/            metrics, stats, focus insights, auth, speech end detection
scripts/            content generation (Batch API), seeding
content/            starter and generated sentences
drizzle/            SQL migrations
tests/              unit, component, integration, e2e, live and smoke tests
```

Detailed documentation in Czech (setup, content, database, tests) is in [docs/README.cs.md](docs/README.cs.md).
