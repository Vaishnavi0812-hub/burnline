# Burnline — guidelines for Junie

Burnline is a Fearless Draft series strategist for League of Legends coaching staffs (Cloud9 × JetBrains
"Sky's The Limit" hackathon, Category 2). Read this before changing code.

## Layout
- `packages/engine` — pure TypeScript draft engine shared by server and browser. No I/O, no DOM, no Node APIs.
  - `draft.ts` draft order, Fearless locks, action validation
  - `value.ts` proficiency, future-game weights, future-value maths
  - `recommend.ts` scoring + human-readable reasons
  - `simulate.ts` seeded Monte Carlo series simulation
  - `scout.ts` runway / concentration / denial targets
- `apps/server` — Fastify + node:sqlite API. `grid.ts` (GRID GraphQL), `ddragon.ts` (Data Dragon), `brief.ts` (Claude brief + deterministic fallback).
- `apps/web` — Vite + React + Framer Motion UI. Imports the engine directly for instant recommendations.
- `http/` — JetBrains HTTP Client suite that exercises the whole API with assertions.

## Commands
- `npm run dev` — server :8787 + web :5173 (proxy `/api`)
- `npm test` — Vitest for engine + API (must stay green)
- `npm run typecheck` — strict TS across all three packages
- Run `http/burnline.http` against a fresh dev server as an end-to-end smoke test.

## Invariants (do not break)
1. **Never fabricate esports data.** Demo rosters are fictional and tagged `source: "demo"`; every pool entry carries a `source`. The UI must keep showing provenance pills.
2. **The engine is deterministic and pure.** Simulations take a seed. Keep functions free of `Date.now()`/`Math.random()` except the seeded PRNG.
3. **Draft rules live only in `draft.ts`.** Hard Fearless = earlier picks locked for both teams; soft = for the picking team; bans never lock.
4. **Every recommendation must be explainable**: keep `components` (now / denyNow / denyFuture / futureCost / selfCost) consistent with `score`, and keep reasons perspective-neutral.
5. **The AI brief only sees the analysis packet.** Do not add free-form recall; the template fallback must keep working with no credentials.
6. **GRID is optional and unverified** until tested with a real key; surface GRID errors verbatim.
7. Validate all API input with zod; return `{ error }` JSON with correct status codes (400 / 404 / 409).

## Style
- TypeScript strict, `noUncheckedIndexedAccess`. Prefer small pure functions in the engine.
- Add a Vitest case for every engine rule or API behaviour you change.
- UI: dark theme tokens in `apps/web/src/styles.css`; chart colours are validated, so reuse `--series-*` / `--c-*` variables, never new ad-hoc hues.
