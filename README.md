# Burnline: Fearless Draft series strategist

**Every pick burns. Plan the whole series.**

Burnline is a draft-preparation and live-draft tool for professional League of Legends coaching staffs playing under **Fearless Draft**. Built for the Cloud9 × JetBrains *Sky's The Limit* hackathon (Category 2: League of Legends macro scouting & draft management).

Under (hard) Fearless Draft, a champion picked in one game of a Bo3/Bo5 is unavailable to **both** teams for the rest of the series. Single-game draft tools treat each draft as independent. Burnline doesn't: it prices every pick against the games still to come.

## What it does

| Workflow | What the coach gets |
|---|---|
| **Objective setups** | From official GRID positional data (1,682 pro games): how many players each team commits to every dragon, grub, herald, Atakhan, baron and elder spawn, which role is absent, and expected objective control (xObj) before and after the setup. Held-out AUC 0.783 vs 0.720 for gold alone. Replay any instance on the map. |
| **Next pick/ban forecast** | A conditional-logit model trained on 2025 pro drafts. On all 2026 drafts it has the real pick in its top 5 48.5% of the time (meta baseline 30.5%). See [docs/DRAFT_PREDICTION.md](docs/DRAFT_PREDICTION.md). Comfort erosion across 1,818 real Fearless series: [docs/FEARLESS_COST.md](docs/FEARLESS_COST.md). |
| **Live draft board** | Run the 20-step tournament draft (both sides) in real time. Fearless-locked champions are shown as burned. Each recommendation is decomposed into *comfort now*, *deny this game*, *deny rest of series* and *our future cost*, with plain-language reasons. Tunable weights. |
| **Series plan** | Seeded Monte Carlo simulation of the rest of the series: probability each game is played, pool-exhaustion risk per player per game, draft comfort by game, and the **steal risk** on each of our comfort picks (chance the opponent picks it first and burns it for us). |
| **Scouting** | Per-player comfort runway vs games left, top-3 dependency, burned champions, **denial targets** (champions whose loss costs the opponent the most future comfort), flex threats, burn ledger. |
| **Pre-game brief** | A brief written only from the computed analysis packet: by Claude when credentials are available, otherwise by a deterministic template using the same numbers. The packet is viewable. |
| **Rosters & pools** | Import any of 202 pro teams (roster + pools from public pro games), edit tiers, or import CSV. |

### The model, in one line

```
score(pick) = comfort_now + α·deny_this_game + β·deny_rest_of_series − γ·our_future_cost
```

* **Proficiency** comes from the coach-assigned tier (S 1.0, A 0.8, B 0.6, C 0.4), nudged by observed records via a shrunk win rate (prior of 50% over 5 games).
* **Future value** of a player's pool is `Σₖ wₖ · vₖ`: the sorted remaining proficiencies weighted by the probability each later game is played (Bo5 at even odds: games 4 and 5 are played 75% / 37.5% of the time). Burning a champion costs exactly the drop in that sum.
* **Denial** under hard Fearless is the same calculation applied to the opponent's pools.
* Bans never burn, so ban value is the opponent's marginal loss this game plus a flex bonus.

All of this is in [`packages/engine`](packages/engine/src) as pure, tested TypeScript, shared by the server and the browser.

## Data: what is real and what is not

| Source | Status |
|---|---|
| **Riot Data Dragon** (champion list, names, icons) | Real, live, cached to disk for offline use. No key needed. |
| **GRID official esports data** | The official hackathon GRID files (LoL, 745 series) are read from a local clone and never committed, per the data licence. `npm run grid:build` turns them into per-team objective-setup profiles and the xObj model. |
| **Leaguepedia** | 5,977 public pro games (2025–2026), CC BY-SA 3.0, committed in `data/pro/`. Real rosters and champion pools for the Fearless planner. |
| **CSV / manual pools** | Whatever the staff enters; tagged `csv` / `manual`. |
| **Demo rosters** (Team Nimbus, Basalt Gaming) | **Fictional.** Invented players and pools, tagged `source: "demo"` and labelled throughout the UI. They do not describe any real player. |

Every pool entry carries its source, and the UI shows provenance pills on scouting and series screens.

## Quick start

Requirements: Node.js 22.5+ (uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env      # optional: Anthropic credentials, STL_DATA_DIR
npm run dev               # API on :8787, web on http://localhost:5173
```

Open <http://localhost:5173> → **Open the demo series**.

For AI-written briefs: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`. Without credentials, briefs fall back to the deterministic template and the header shows "AI briefs template only".

Production: `npm run build && npm start` serves the built web app and API from one process on `:8787`.

## Testing

```bash
npm test             # Vitest: engine rules, value maths, simulation, API, GRID parsing (27 tests)
npm run typecheck    # strict TypeScript across engine, server and web
```

`http/burnline.http` is a 12-request **JetBrains HTTP Client** suite with assertions covering the whole API (create series → draft → illegal action → validation → simulate → scout → brief → cleanup). Run it from the IDE gutter, or with the CLI:

```bash
ijhttp --env-file http/http-client.env.json --env dev http/burnline.http
```

## JetBrains integration

* **`.junie/guidelines.md`**: project guidelines for Junie, JetBrains' coding agent: architecture, commands and the product's invariants (no fabricated data, pure deterministic engine, explainable scores).
* **`.run/`**: shared run configurations for WebStorm / IntelliJ IDEA: dev servers, the Vitest suite, and the production build + serve.
* **`http/`**: the JetBrains HTTP Client suite above, with `dev` and `web-proxy` environments.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React + Framer Motion UI] --> ENG1[engine: live recommendations]
  end
  UI -- REST /api --> API[Fastify API]
  API --> ENG2[engine: simulate · scout · packet]
  API --> DB[(SQLite via node:sqlite)]
  API --> DD[Riot Data Dragon]
  API --> GRID[GRID GraphQL]
  API --> CLAUDE[Claude API: brief]
  ENG1 -. same package .- ENG2
```

* `packages/engine`: draft order and Fearless rules, value model, recommender, Monte Carlo simulator, scouting. No I/O.
* `apps/server`: Fastify, zod validation, SQLite document store, Data Dragon cache, GRID adapter, Claude brief (`claude-opus-5-6`, structured output, server-side refusal fallbacks, deterministic fallback).
* `apps/web`: Vite + React + TypeScript, validated chart palette, dark design system.

## Limitations (honest)

* Proficiency models **comfort**, not matchups, synergies or patch strength. Those need data Burnline doesn't have yet.
* The simulator's game outcomes are a base win chance shifted by draft comfort. It is a tool for reasoning about pool erosion, not a match predictor.
* Single-workspace app with no authentication; deploy behind your organisation's access control.
* GRID integration is unverified until run with a real key.

## Legal

Burnline was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project. Not an official Cloud9 product. Code is MIT licensed.
