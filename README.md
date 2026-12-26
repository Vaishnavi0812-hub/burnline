# Burnline

**Scout the setup, not just the scoreboard.**

Burnline is a scouting and draft-preparation tool for professional League of Legends coaching staffs. It was built for the Cloud9 × JetBrains *Sky's The Limit* hackathon, Category 2 (macro scouting and draft management). It covers both blueprints in one workflow:

* **Macro scouting: objective setups.** For every dragon, grub, herald, Atakhan, baron and elder spawn, Burnline shows where all ten players were and how many each team committed. It shows which role was missing and how much the positioning changed the odds, measured as **expected objective control (xObj)**. This uses the official GRID positional feeds: 1,682 pro games and 15,838 objective spawns.
* **Draft management: a Fearless series planner.** It prices every pick against the games still to come and forecasts the opponent's next pick or ban with a model tested on 2,971 unseen pro drafts. Rosters and pools for 202 real pro teams come from public data.

Everything shown in the app is computed from real pro games, validated on data the models never saw, and reported with its sample size.

## Headline results

| Question | Result | Write-up |
|---|---|---|
| Does knowing the setup predict who takes the objective? | Held-out AUC **0.783** with setup vs **0.720** for gold alone. Dragon 0.732 → 0.790, herald 0.789 → 0.819 (trained before 2026, tested on 3,865 spawns from 2026). | [METHODOLOGY.md](docs/METHODOLOGY.md) |
| Can we forecast the opponent's next pick? | Real pick in the top 5 **48.8%** of the time and in the top 10 **71.0%** (meta baseline: 30.5%, 48.9%). 29,705 picks from 2026, predicted only from earlier games. | [DRAFT_PREDICTION.md](docs/DRAFT_PREDICTION.md) |
| How hard does Fearless hit a team's comfort? | By game 5, **64.6%** of a team's top-5 comfort champions are already burned (1,818 pro series). The measured win cost is small and not yet significant; we report that as it is. | [FEARLESS_COST.md](docs/FEARLESS_COST.md) |
| Which setup beats this opponent? | Against Cloud9's usual dragon setup, league teams that had 3 players at the pit took it 66% of the time; a 4th player added 1 point. Commit counts alone predict 2026 objectives with AUC 0.635. | In the app (Counter-setup) |
| Should picks be scored on matchup and synergy win rates? | Tested, and no: on 2026 games those rates alone score AUC 0.49 (coin flip), and adding them to team strength makes predictions worse. Burnline shows them as history, not as score. | [DRAFT_STRENGTH.md](docs/DRAFT_STRENGTH.md) |
| What does it say about Cloud9? | Example: in the 20 s before grubs are taken, C9's top laner is away from the fight 32% of the time, against a league rate of 49% (n=161, z=−4.3). | In the app |

## What a coach does with it

| Screen | What it shows |
|---|---|
| **Setups** | Pick a team and an objective. A **counter-setup** panel shows how many players to commit against this team, by gold state. You also get its take rate, readiness at spawn and concede rate against the league, plus setup-added and execution (takes minus xObj). Findings appear only where they are statistically distinguishable from the league. A heatmap shows where each role stands at spawn. **Replay any instance** on the minimap, with all ten champions, the clock, kills and the live xObj panel. |
| **Series → Draft board** | Run the 20-step draft live. Fearless burns are shown as ash. Recommendations are split into *comfort now*, *deny now*, *deny rest of series* and *our future cost*, with each pick's pro lane and synergy record shown as context. When the opponent is on the clock, **"What pros in this seat pick next"** shows the learned forecast with its tested accuracy. |
| **Series → Series plan** | A seeded Monte Carlo simulation of the rest of the series: chance each game is played, each player's pool-exhaustion risk, and the chance the opponent takes one of our comfort picks first. |
| **Series → Objective setups** | Both teams' setup profiles side by side, matched automatically to the GRID team. |
| **Series → Brief** | One pre-game brief built only from the computed numbers, with the source packet viewable. Claude writes it when credentials are set, otherwise a deterministic template does. |
| **Teams** | Import any of 202 pro teams: the roster is the most frequent player per role, and pools are 12 months of their pro games with tiers from games and win rate. You can also edit tiers by hand or import CSV. |

## Data: what is real

| Source | Use | Licence and handling |
|---|---|---|
| **Official GRID hackathon data** (745 LoL series) | Objective setups, xObj, replays | Hackathon use only. Read from a local clone. Derived files go to the git-ignored `data/grid/` and are **never committed or hosted**. |
| **Leaguepedia** (5,977 pro games, 2025–2026) | Rosters, pools, draft forecast, Fearless analysis, role assignment | CC BY-SA 3.0, committed in [`data/pro/`](data/pro) with attribution |
| **Riot Data Dragon** | Champion names, icons, minimap | Live, cached to disk |
| **Demo rosters** (Team Nimbus, Basalt Gaming) | A sandbox series | **Fictional**, tagged `source: "demo"` and labelled in the UI |

The header shows the status of each source live. Every pool entry carries its source.

## Quick start

Requirements: Node.js 22.15+ (uses the built-in `node:sqlite` and zstd decompression).

```bash
npm install
npm run dev                  # API on :8787, web on http://localhost:5317
```

The app opens on a real Cloud9 vs Team Liquid Bo5 (hard Fearless) built from pro data.

**Objective setups** need the official GRID files, which can't be redistributed:

```bash
# clone next to this repo (or set STL_DATA_DIR to its path)
cd ..
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter
cd stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta && cd ../burnline
npm run grid:build           # extract + profile + xObj fit, a few minutes
```

**AI-written briefs** (optional; the template works without them): `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`

**Production:** `npm run build && npm start` serves the web app and API from one process on `:8787`.

**Hosted judge demo:** a `Dockerfile` that never contains GRID data, plus an access-token gate so GRID-derived screens are visible only to judges. The server refuses that data on a public address with no token set. See [docs/DEPLOY.md](docs/DEPLOY.md).

## Architecture

```mermaid
flowchart LR
  subgraph Offline pipelines
    G[GRID feeds, local] --> X[tools/grid: extract, roles, build-setups] --> S[(data/grid: setups + replays)]
    L[Leaguepedia API] --> C[tools/leaguepedia: fetch, compile] --> P[(data/pro: games.json)]
    P --> B[tools/predict: backtest, fearless-cost] --> M[(draft-model.json, fearless-cost.json)]
  end
  subgraph Server [Fastify API]
    SD[SetupData]
    PD[ProData: import, forecast, ledger]
    DB[(SQLite: teams, series, briefs)]
    AI[Claude brief / template]
  end
  S --> SD
  P --> PD
  M --> PD
  subgraph Browser [React + Three.js + Framer Motion]
    UI[Setups · Draft board · Plan · Brief] --> ENG[engine: live recommendations]
  end
  UI -- REST /api --> Server
```

* [`packages/engine`](packages/engine/src): pure, deterministic TypeScript shared by server, browser and pipelines. It holds the draft rules, the value model, simulation, the setup geometry, the logistic and conditional-logit fitting, and the rolling draft index.
* [`apps/server`](apps/server/src): Fastify with zod-validated input, a SQLite document store and the Data Dragon cache. The Claude brief uses `claude-opus-5-6` with structured output, a server-side refusal fallback and a deterministic fallback.
* [`apps/web`](apps/web/src): Vite, React and TypeScript. The 3D views use React Three Fiber (three.js): objective replays with champions moving on a 3D Rift, formation heatmaps as density terrain, and the landing scene's Fearless burn ledger. All are built from the real data, load only when opened, and fall back to the SVG maps when WebGL is unavailable or reduced motion is set. Chart colours pass a colour-blind-safety validator.
* [`tools/`](tools): reproducible offline pipelines. Every published number comes from a command in [METHODOLOGY.md](docs/METHODOLOGY.md#reproduce).

## Testing

```bash
npm test             # 50 Vitest tests: engine rules, value maths, simulation, setup geometry, xObj,
                     # draft index & conditional logit, API (teams, series, pro import, forecast, setups)
npm run typecheck    # strict TypeScript (noUncheckedIndexedAccess) across engine, server and web
```

[`http/burnline.http`](http/burnline.http) is a JetBrains HTTP Client suite with assertions on every response. It walks the API end to end: health, series, draft, an illegal action, simulate, scout, brief and cleanup.

## JetBrains

* [`.junie/tasks.md`](.junie/tasks.md): the scoped tasks the team runs with Junie in the IDE, each with acceptance checks.
* [`.junie/guidelines.md`](.junie/guidelines.md): guidelines for Junie, JetBrains' coding agent. They cover the architecture, the commands and the invariants: no fabricated data, GRID data never committed, a pure engine, explainable scores.
* [`.run/`](.run): shared WebStorm and IntelliJ IDEA run configurations for the dev servers, the tests and the production build.
* [`http/`](http): the HTTP Client suite above.
* See [AI_SHOWCASE.md](AI_SHOWCASE.md) for how AI was used, in building Burnline and inside the product.

## Limitations

* Setups are measured, not causal. A low "ready at spawn" rate can be a choice, for example trading the objective for a tower elsewhere. Burnline shows the trade (absent roles, concede rate) but doesn't judge it.
* The draft model reads roles from the final role assignment, so flex picks carry slight hindsight. Patches are only absorbed through 30–45 day windows.
* The GRID data covers LCK, LEC, LTA and LCS. LPL and other regions have draft data but no setup data.
* There are no per-user accounts. Access is a single shared token (see [DEPLOY.md](docs/DEPLOY.md)), which suits one coaching staff or a judging panel.

## Legal

Burnline was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project. It is not an official Cloud9 product. GRID data is used under the hackathon's data licence and is not redistributed. Pro match data © Leaguepedia contributors, CC BY-SA 3.0. Code: MIT.
