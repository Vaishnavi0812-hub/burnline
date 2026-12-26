# Junie task list

These are real, scoped improvements for Junie, JetBrains' coding agent, to do inside WebStorm or IntelliJ IDEA. Each task is small enough for one session, and its result can be checked.

Junie reads [guidelines.md](guidelines.md) first. After each task, run `npm test` and `npm run typecheck`, then commit with a message that says Junie did the work.

## 1. HTTP Client coverage for the newer endpoints

**Where:** `http/burnline.http`. Add requests with `client.test` assertions for:

| Request | Expected |
|---|---|
| `GET /api/pro/ledger` | 5 games and 50 distinct champions |
| `GET /api/pro/records` | Has `records.matchup` |
| `GET /api/series/{{seriesId}}/forecast` after starting a game | `predictions.length === 10`; probabilities in descending order |
| `GET /api/setups/teams/47351/counter?kind=dragon` | 6 options, or 503 when GRID data isn't built |
| `POST /api/access` with a wrong token | 200 when no token is configured, otherwise 401 |

**Done when:** the whole file runs green from the IDE gutter against `npm run dev`.

## 2. Export a team's setup scouting

**Where:** the Setups page. Add an "Export" button that downloads a Markdown report for the selected team and objective. The report contains:
- the KPIs against the league;
- the findings, with n and z;
- the counter-setup recommendation;
- the five most recent instances.

**Build it client-side** from data already loaded; add no new endpoint.

**Test:** add a Vitest test for the pure function that builds the Markdown.

## 3. Side-by-side team comparison on the Setups page

**What:** a second team selector ("compare with") that shows both teams' KPI rows and counter-setup bars together for the chosen objective. Reuse the existing components; keep colours to the existing `--series-us` / `--series-them` tokens.

**Done when:** the URL holds both team ids, so the view can be shared.

## 4. Draft-board keyboard shortcuts

**Keys:**

| Key | Action |
|---|---|
| `/` | Focus the champion search |
| `Enter` | Lock in the staged champion |
| `Ctrl+Z` | Undo |
| `1`–`6` | Stage the forecast panel's suggestions |

**Rules:** ignore keys while an input has focus (except `Enter` in search). Show a small "?" help popover.

## 5. Patch boundary in the draft forecast

**Where:** `packages/engine/src/predict.ts`. Add an optional feature: the champion's presence since the start of the current patch (`ProGame.patch`).

**Test:** run `npm run pro:backtest`. Keep the feature only if 2026 top-5 accuracy for picks or bans improves by at least 0.5 points. Record the result either way in `docs/DRAFT_PREDICTION.md`.

## Record what happened

For each task, add a short entry to the "Built with Junie" section of `AI_SHOWCASE.md`:
- the prompt you gave Junie;
- what it changed;
- what you corrected by hand.

These entries are what the AI-workflow bonus prize judges.
