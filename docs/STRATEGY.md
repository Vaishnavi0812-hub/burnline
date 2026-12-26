# Strategy and decision record

How Burnline's scope was chosen, and how it changed once real data was available. Last updated 2026-12-26.

## 1. What the competition asks for

The confirmed rules, the 2025 edition, the field of public entries and the literature are summarised in [RESEARCH.md](RESEARCH.md). Stage One is pass/fail: the project must fit the theme and use at least one JetBrains tool. Stage Two scores five equally weighted criteria: technological implementation, design, potential impact, quality of idea and presentation.

## 2. Concepts considered

Scored 1–5 against the five published criteria (equal weight, matching the 2025 rules), plus **data risk** (can we demo it honestly without private data?) and **crowding** (how many other teams will build the same thing).

| # | Concept | Cat | Impl | Design | Impact | Idea | Demo | Data risk ↓ | Crowding ↓ | Total |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Burnline: Fearless series economy planner** | 2 | 5 | 5 | 5 | 5 | 5 | low | low | **25** |
| 2 | Single-game AI draft assistant | 2 | 4 | 4 | 3 | 2 | 4 | low | **very high** | 17 |
| 3 | Macro objective-timing scout (dragons/herald from GRID events) | 2 | 4 | 4 | 4 | 4 | 3 | **high** (needs event feed) | med | 19 |
| 4 | Jungle pathing predictor | 2 | 4 | 4 | 4 | 4 | 2 | **high** (positional data) | med | 18 |
| 5 | Opponent tendency report generator (LLM over GRID) | 2 | 3 | 3 | 4 | 3 | 3 | med | high | 16 |
| 6 | VALORANT utility placement heatmaps | 1 | 4 | 5 | 4 | 3 | 3 | **high** (coords) | high | 19 |
| 7 | Operator/sniper tendency profiler | 1 | 4 | 4 | 4 | 4 | 3 | **high** | med | 19 |
| 8 | VALORANT round economy & buy predictor | 1 | 4 | 4 | 3 | 3 | 4 | med | med | 18 |
| 9 | Retake success simulator | 1 | 4 | 4 | 3 | 4 | 3 | high | low | 18 |
| 10 | Booth game: "Burn Draft" fan duel vs the engine | 3 | 4 | 5 | 3 | 4 | 5 | none | med | 21 |
| 11 | Booth game: crowd-predicted live draft | 3 | 3 | 4 | 3 | 4 | 3 | none | low | 17 |
| 12 | Booth reaction/aim arcade | 3 | 4 | 4 | 2 | 1 | 5 | none | **very high** | 16 |

### What we chose, and how it changed

We started with **#1, the Fearless series planner**:
- It matches the Category 2 brief, which names Fearless Draft.
- No public entry models burn cost and steal risk across games.
- It works on coach-entered pools.

The first build ran on fictional demo rosters, which was its biggest weakness.

Two things changed the plan:
1. **The official GRID hackathon data carries all ten player positions on every event.** That removed #3's data risk: objective setups could be measured from official data, and the one published attempt had to use broadcast video. #3 became the headline feature: setup reconstruction, xObj, team fingerprints and replays.
2. **Leaguepedia's public pro data (CC BY-SA)** gave real rosters and pools for 202 teams and 5,784 full draft orders. #1 now runs on real teams, and a learned next-pick forecast was added with a leakage-free backtest.

The result covers both Category 2 blueprints, macro scouting and draft management, in one prep workflow, and every claim is tested on later games than the models were trained on.

## 3. Judge-level self-assessment

**Strengths**
- **Novelty.** Objective-setup scouting from official positional data is not done by public tools or by other entries we found. It is both measured and prescriptive:
  - **Measured:** xObj gains held-out AUC 0.720 → 0.783.
  - **Prescriptive:** the counter-setup planner says how many players to bring against a given opponent, validated with AUC 0.635 on 2026 spawns.
- **Evidence first.** Every model is time-split, compared with baselines and published with its numbers. Ideas that failed the test were left out of the product, and the evidence is kept:
  - matchup and synergy win rates (AUC 0.49 on 2026 games): [DRAFT_STRENGTH.md](DRAFT_STRENGTH.md);
  - Fearless-rank features in the forecast.
- **Real data throughout.** The app opens on a real Cloud9 vs Team Liquid series. Its findings about Cloud9 come with n and z.
- **Deployable without breaking the data licence.** There is a token-gated judge demo, an image that never contains GRID data, and a server that refuses that data on a public address with no token.
- **Engineering.** Pure shared engine, strict TypeScript, 50 tests, a JetBrains HTTP Client suite and reproducible pipelines.

**Risks the team still owns**
1. **JetBrains use.** This is a Stage One pass/fail item, and it can only be done by the team. Development must continue in WebStorm or IntelliJ with Junie; [.junie/tasks.md](../.junie/tasks.md) lists five real tasks for that. Each must be recorded honestly in `AI_SHOWCASE.md`.
2. **The demo must be deployed by the team** on an account they control, with the token given to judges only ([DEPLOY.md](DEPLOY.md)).

## 4. Before submission (owner: team)
1. Open the repo in WebStorm or IntelliJ IDEA, run Junie on `.junie/tasks.md`, commit as you go, and commit the `.idea/` shared settings.
2. Deploy the judge demo ([DEPLOY.md](DEPLOY.md)) and put the URL and token in the Devpost testing instructions.
3. Configure Anthropic credentials with data retention set as the GRID licence requires, and check brief quality on the C9 vs TL series.
4. Record the under-3-minute video:
   1. Cloud9's setup findings;
   2. the counter-setup panel;
   3. a dragon replay;
   4. the Fearless ledger;
   5. a live draft with the forecast;
   6. the brief.
5. Fill in the Devpost form: category 2, repo URL, video, the JetBrains tools used.
