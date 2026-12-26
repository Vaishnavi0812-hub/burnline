# Methodology

Burnline answers three questions a League of Legends coaching staff asks before a series:

1. **How does this opponent set up for objectives, and when do they give them up?** (Objective setups, xObj.)
2. **What will they pick and ban next?** (Draft forecast.)
3. **How do we spend our champion pools across a Fearless Bo3 or Bo5?** (Series planner.)

Each answer is computed from real data, tested on games the model never saw, and reported with its sample size. This page covers the objective-setup method in full and summarises the other two; their full write-ups are [DRAFT_PREDICTION.md](DRAFT_PREDICTION.md) and [FEARLESS_COST.md](FEARLESS_COST.md).

## Data

| Source | What | Licence and handling |
|---|---|---|
| Official GRID hackathon data ([starter repo](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter)) | 745 LoL series (LCK, LEC, LTA North/South, LCS, 2025–2026); live event feeds with every player's position and the game clock | Hackathon use only. Read from a local clone; derived files live in the git-ignored `data/grid/`. **Never committed or hosted.** |
| Leaguepedia Cargo API | 5,977 pro games, 2025-01-12 → 2026-11-14, with picks, bans, full draft order (5,784 games), players, roles and winners | CC BY-SA 3.0. Committed in `data/pro/` with attribution. |
| Riot Data Dragon | Champion names and icons, Summoner's Rift minimap | Riot "Legal Jibber Jabber" policy |

Synthetic data appears only in unit-test fixtures. Each fixture is labelled as such and none is shown in the product.

## 1. Objective setups and expected objective control (xObj)

### The gap

Riot's public match timelines give player positions once every 60 seconds, which is too coarse to see a setup form. The one published study of objective setups (Gao et al., arXiv 2610.33626) extracted positions from broadcast video and released research code, not a coaching tool. The official GRID feed for this hackathon carries all ten positions with the game clock on every event: about 800 snapshots per game.

### Reconstruction (`tools/grid/feed.ts`, `tools/grid/extract.ts`)

**1. Read the feed.**
- Stream each series' zstd feed and track each game's state.
- Handle rollbacks (`series-!started-game`) and files that contain two feed sessions.

**2. Find the objectives.**
- Spawns are `game-respawned-ATierNPC` / `game-respawned-STierNPC` events. Takes are `player-killed-*TierNPC` events with the actor's team.
- Void grub waves are grouped, and the side with most kills is the taker.
- Atakhan's pit is filled in from later full states.

**3. Sample positions.** Sample every player's position, alive state and team net worth every 2 s, from 90 s before the spawn to 10 s after the take. Late takes get an extra window from 60 s before the take.

**4. Fix the role order.**
- GRID player order is not role order: 58% of team-games needed reordering.
- `tools/grid/roles.ts` assigns roles by scoring all 120 orderings with each player's role history and each champion's role distribution from the Leaguepedia data.

**Result:** 1,682 valid games and 15,838 objective spawns, all with positions.

### Measures (`packages/engine/src/setups.ts`)

**Committed and region.**
- *Committed* means an alive player within 3,000 map units of the pit.
- *Region* means within 5,500 units.

**Ready at spawn.** At least 3 players committed when the objective spawns.

**Conceded.** At most 1 player committed while the opponent has at least 3.

**Absent role.** A role that is not in the fight area 20 s before the take.

**Expected objective control (xObj).** A logistic regression for P(this team takes the objective), with an L2 penalty and standardised inputs. The features are perspective-symmetric, so each spawn is scored from both sides.

| Model | Inputs |
|---|---|
| Baseline | Gold share and gold difference only |
| Pre-setup (60 s before spawn) | Gold, players alive, dragon soul point, dragon count difference, objective type × side |
| Setup (at spawn) | The pre-setup inputs, plus committed-player difference, region-player difference and mean-distance advantage |

**Derived quantities.**
- **Setup added** = xObj(setup) − xObj(pre-setup): how much a team's positioning changed its odds.
- **Execution** = actual takes − xObj(setup): whether it converted what it set up (like goals minus xG in football).

### Validation

**Split.**
- **Train:** games before 2026-01-01 (11,973 spawns).
- **Test:** 2026 games (3,865 spawns).

**Overall results.**

| Model | AUC | Log loss | Brier | Accuracy |
|---|---|---|---|---|
| Gold only | 0.720 | 0.610 | 0.212 | 65.2% |
| Pre-setup state | 0.746 | 0.593 | 0.204 | 68.2% |
| **State + setup** | **0.783** | **0.558** | **0.190** | **71.0%** |

**Held-out AUC by objective, pre-setup → with setup.**

| Objective | AUC |
|---|---|
| Dragon | 0.732 → 0.790 |
| Rift Herald | 0.789 → 0.819 |
| Elder | 0.689 → 0.720 |
| Void Grubs | 0.654 → 0.658 |
| Baron | 0.821 → 0.816 |

What these numbers say:
- **Where positioning matters:** at dragon, herald and elder, positioning adds information beyond gold and numbers.
- **Where it doesn't:** at baron, game state already decides most outcomes. Grubs are early-game coin flips decided by lane priority.
- **Calibration:** the 10-bin tables are shown in the app's model card.
- **Atakhan:** the 2026 test set has no Atakhan spawns, so Atakhan is not separately validated.

### Team findings

A tendency is reported only when it is statistically distinguishable from the league rate:
- |z| ≥ 2 and n ≥ 8;
- n ≥ 20 for xObj-based metrics.

Each finding is shown with its n and z. For example, Cloud9's top laner is away from the fight area in the 20 s before grubs are taken 32% of the time, against 49% for the league (n=161, z=−4.3).

### Counter-setup (prescriptive)

For a scouted opponent and an objective, Burnline answers "how many players should we bring?":
1. **League table.** Count spawns and takes by our committed players at the spawn (0–5) × their committed players (0–5). This is done for each objective type and gold state, from both teams' perspectives.
2. **Weighting.** Average each row over this opponent's own commitment histogram for that objective.
3. **Shrinkage.** Shrink each cell toward its row rate with 8 pseudo-spawns, so thin cells don't swing the answer.
4. **Sweet spot.** Mark the fewest players within 2 points of the best rate. Rows supported by fewer than 15 spawns are shown faded.

**Validation.** A table built from games before 2026 predicts 2026 objective outcomes from the two commit counts alone with AUC 0.635 (7,256 team-spawns).

**Example.** Against Cloud9's dragon setups, league teams with 3 at the pit took it 66% of the time; a fourth player added 1 point.

This is an association: it describes what happened when teams arrived with N players. It does not claim that sending N players causes the result.

## 2. Draft forecast (summary)

**Model.** A conditional logit over legal champions at each draft step, with 13 features:
- player comfort, share and recent form, for both teams;
- role fit;
- the meta;
- team habits.

**No leakage.** A rolling index ensures every prediction sees only earlier games.

**Results.** Trained on 2025 drafts and tested on all 2,971 2026 drafts:
- **Picks:** the real pick is in the top 5 48.8% of the time (meta baseline 30.5%) and in the top 10 71.0% of the time.
- **Bans:** top 5 48.0% (meta 45.4%), widening to a 5–8 point lead in games 3–5.

Full write-up: [DRAFT_PREDICTION.md](DRAFT_PREDICTION.md).

## 3. Fearless series planner (summary)

**Pick value.** A pick's value is its comfort now, plus its denial of the opponent now and later, minus what burning it costs our own later games. Later games are weighted by the probability they are played.

**Proficiency.** Tiers from games played and win rates in real pro games, shrunk toward 50% (5-game prior).

**Series simulation.** A seeded Monte Carlo simulation of the rest of the series estimates:
- pool exhaustion risk per player;
- the risk the opponent picks one of our comfort champions first.

**Measured erosion.** Across 1,818 real series, 64.6% of a team's top-5 comfort champions are burned by game 5. The measured win cost of burned comfort, controlling for team strength, is small and not significant (+2.0 points for 20 points less burned; 95% CI −1.5 to +5.2).

Full write-up: [FEARLESS_COST.md](FEARLESS_COST.md).

**Matchups and synergy.** Should the score use champion, lane-matchup and synergy win rates? We tested it: on 2026 games those rates alone predict winners with AUC 0.49, and adding them to team strength (Elo, AUC 0.663) makes predictions slightly worse. They are shown on the draft board as history and kept out of the score. Full write-up: [DRAFT_STRENGTH.md](DRAFT_STRENGTH.md).

## 4. The brief

The pre-game brief is generated only from a JSON packet of the computed numbers: setup findings, draft dependencies and exhaustion risks.
- **With Anthropic credentials,** Claude writes it under a structured-output schema and a rule to cite only packet facts.
- **Without credentials,** a deterministic template writes it from the same packet.
- **Inspection:** the packet is shown next to the brief so a coach can check every claim.

## Reproduce

```bash
npm run pro:fetch && npm run pro:compile   # optional: refresh Leaguepedia data (already committed)
npm run pro:backtest                       # draft forecast, about 3 min
npm run pro:fearless                       # comfort-erosion analysis
npm run pro:strength                       # matchup / synergy / comfort vs winners, and pro records
npm run grid:build                         # needs the GRID starter data cloned next to this repo
npm test                                   # 42 tests
```
