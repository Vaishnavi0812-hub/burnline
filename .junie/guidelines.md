# Burnline: guidelines for Junie

Burnline is a scouting and draft-preparation tool for League of Legends coaching staffs (Cloud9 × JetBrains "Sky's The Limit", Category 2). It has two halves:
- **Objective setups:** official GRID positional data → xObj.
- **Fearless series planning:** real pro drafts → value model and next-pick forecast.

Read this before changing code.

## Layout
- `packages/engine`: pure TypeScript shared by the server, the browser and the pipelines. No I/O, no DOM, no Node APIs.
  - `draft.ts`: draft order, Fearless locks, action validation.
  - `value.ts`, `recommend.ts`, `simulate.ts`, `scout.ts`: series value model, recommendations, seeded Monte Carlo, scouting.
  - `pro.ts`: pro-game types, team summaries, roster and pool building from public pro games.
  - `setups.ts`: objective-setup geometry (committed / region / absent), xObj features, team profiles and findings.
  - `logistic.ts`: logistic regression (IRLS) and evaluation (AUC, log loss, calibration).
  - `predict.ts`: rolling `DraftIndex`, draft features, conditional logit, rank metrics.
- `apps/server`: Fastify + node:sqlite API.
  - `pro.ts`: Leaguepedia data, team import, ledger, live forecast.
  - `setups.ts`: serves `data/grid` outputs.
  - `brief.ts`: Claude brief with a deterministic fallback.
  - `ddragon.ts`: Data Dragon.
- `apps/web`: Vite + React + Framer Motion UI. It imports the engine directly for instant recommendations. 3D scenes live in `src/components/cinema/` (React Three Fiber). They are lazy-loaded, must render only real data, and every 3D view keeps its 2D SVG fallback; don't import `three` outside that folder, or it lands in the main bundle.
- `tools/grid`: GRID feed extraction (`feed.ts`, `extract.ts`), role assignment (`roles.ts`), profiles and xObj fit (`build-setups.ts`).
- `tools/leaguepedia`: fetch and compile public pro games.
- `tools/predict`: draft-forecast backtest and Fearless comfort-erosion analysis.
- `http/`: JetBrains HTTP Client suite that exercises the whole API with assertions.

## Commands
- `npm run dev`: server on :8787, web on :5317 (proxies `/api`).
- `npm test`: Vitest. Must stay green.
- `npm run typecheck`: strict TS across all three packages.
- `npm run grid:build`: rebuild setups from the GRID clone (`STL_DATA_DIR`, default `../stl-hackathon-2026-grid-starter`).
- `npm run pro:backtest`, `npm run pro:fearless`: regenerate `data/pro/draft-model.json` and `data/pro/fearless-cost.json`.

## Invariants (do not break)
1. **Never fabricate esports data.**
   - Demo rosters are fictional and tagged `source: "demo"`.
   - Test fixtures say they are fixtures.
   - Every published number must come from a reproducible command.
2. **Never commit GRID data or anything derived from it.** That covers:
   - `.zst` and `.jsonl` files;
   - copies of `meta/`;
   - anything in `data/grid/`.

   Check `git diff --cached --name-only` before every commit. GRID data must not be hosted publicly. `apps/server/src/access.ts` enforces this: keep every new GRID-derived route under `/api/setups/` or `/api/series/:id/setups`, so the token gate and the fail-closed rule cover it.
3. **No look-ahead.** Models are validated on later games than they are trained on. Features for a game may only use games played before it (`DraftIndex.advance`).
4. **The engine is deterministic and pure.** Randomness only comes from seeded PRNGs.
5. **Draft rules live only in `draft.ts`.**
   - Hard Fearless: earlier picks are locked for both teams.
   - Soft Fearless: earlier picks are locked for the picking team only.
   - Bans never lock.
6. **Every recommendation and finding must be explainable.**
   - Recommendation components must sum to the score.
   - Findings carry n and z.
   - Findings below the thresholds in `setups.ts` are not shown.
7. **The AI brief sees only the analysis packet.** The template fallback must keep working with no credentials.
8. **Validate all API input with zod.** Return `{ error }` JSON with correct status codes (400 / 404 / 409 / 503).

## Style
- TypeScript strict with `noUncheckedIndexedAccess`. Prefer small pure functions in the engine.
- Add a Vitest case for every engine rule or API behaviour you change.
- UI: dark theme tokens are in `apps/web/src/styles.css`. Chart colours are validated, so reuse the `--series-*` / `--c-*` variables and never add new ad-hoc hues.
- Write files as UTF-8. Several sources contain non-ASCII characters (·, →, −).
