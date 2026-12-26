# Predicting the next pick or ban in pro Fearless drafts

At every step of a live draft, Burnline shows the probability of each legal champion being the acting team's next pick or ban. This page explains how the model works, how it was tested and what the test showed.

All numbers come from `data/pro/draft-model.json`, written by `npm run pro:backtest`. The run is deterministic: the PRNG is seeded and the data is committed.

## Data

- **Source:** 5,977 primary-tier pro games, 2025-01-12 → 2026-11-14, from Leaguepedia (CC BY-SA 3.0). The games come from LCK, LPL, LEC, LCP, LTA/LCS, CBLOL, First Stand, MSI, EWC, Worlds and others.
- **Draft order:** 5,784 games have the full 20-step order, which is what the model predicts.
- **Fearless:** these are Fearless-era series. 1,949 of 1,963 multi-game series never repeat a pick.

## Method

**Prediction task.** At each draft step, rank every legal champion for the acting team. A champion is illegal if it has already been picked or banned in this game, or picked in an earlier game of the series (hard Fearless).

**No leakage from the future.** Features come from a rolling index of games played *strictly before* the predicted game. Games with the same timestamp can't see each other. Window lengths:

| Data | Window |
|---|---|
| Player history | 365 days |
| Player recent form | 45 days |
| Meta presence | 30 days |
| Champion role mix | 90 days |
| Team habits | 180 days |

**Model.** A conditional logit (a softmax over the legal champions at that step) with 15 features. It is fitted by Newton's method with backtracking and an L2 penalty. Picks and bans have separate weights.

**Features.** The features cover both teams:

| Group | Features |
|---|---|
| Acting team's open roles | Player comfort, share and recent form; the champion's rank among the player's *still-legal* champions; role fit |
| Opponent | The same four features, because bans target the opponent and picks can deny them |
| Context | 30-day meta presence; the team's own pick and ban rates; the opponent team's pick rate; how often teams ban the champion against this opponent |

**Split.**
- **Train:** a reservoir sample of 9,000 picks and 9,000 bans from drafts played between 2025-03-01 and 2025-12-31. January and February are warm-up for the index.
- **Test:** every 2026 draft (2,971 games).
- **Skipped:** 59 steps whose recorded champion was illegal in our reconstruction, mostly data-entry quirks.
- **Product weights:** the weights the app uses are refitted on all data from March 2025 on.

## Results on unseen 2026 drafts

### Picks (29,705 predictions)

| Model | Top 1 | Top 3 | Top 5 | Top 10 | Log loss |
|---|---|---|---|---|---|
| Uniform over legal champions | 0.7% | 2.1% | 3.5% | 7.0% | 4.958 |
| Meta presence (30 days) | 8.9% | 21.1% | 30.5% | 48.9% | 3.799 |
| Own player comfort | 8.3% | 21.2% | 31.4% | 50.1% | 4.064 |
| **Burnline model** | **14.2%** | **34.0%** | **48.5%** | **70.7%** | **3.171** |
| Burnline model without Fearless rank features | 14.5% | 34.2% | 48.8% | 71.0% | 3.173 |

### Bans (29,702 predictions)

| Model | Top 1 | Top 3 | Top 5 | Top 10 | Log loss |
|---|---|---|---|---|---|
| Uniform over legal champions | 0.7% | 2.0% | 3.4% | 6.8% | 4.994 |
| Meta presence (30 days) | 14.8% | 33.2% | 45.4% | 63.0% | 3.572 |
| Opponent player comfort | 4.6% | 12.6% | 20.3% | 36.7% | 4.279 |
| **Burnline model** | **14.6%** | **34.3%** | **47.9%** | **69.4%** | **3.238** |
| Burnline model without Fearless rank features | 14.6% | 34.4% | 48.0% | 69.5% | 3.239 |

### By game in the series (top 5)

| Game | Picks n | Meta (picks) | Burnline (picks) | Bans n | Meta (bans) | Burnline (bans) |
|---|---|---|---|---|---|---|
| 1 | 11,729 | 31.8% | 48.9% | 11,728 | 44.4% | 45.2% |
| 2 | 10,218 | 30.2% | 49.1% | 10,216 | 47.5% | 49.9% |
| 3 | 5,648 | 29.6% | 47.5% | 5,649 | 44.8% | 49.9% |
| 4 | 1,500 | 28.0% | 46.3% | 1,500 | 43.1% | 48.7% |
| 5 | 610 | 25.2% | 43.9% | 609 | 41.1% | 49.4% |

By phase, top 5 hit rates are:

| Phase | Top 5 |
|---|---|
| First ban phase | 49.8% |
| First pick phase | 43.8% |
| Second ban phase | 45.1% |
| Second pick phase | 55.5% |

Second-phase picks are the easiest because open roles narrow the choice.

## What this shows

1. **Pro picks are about half predictable from public data.**
   - The real pick is in the model's top 5 48.5% of the time and in its top 10 70.7% of the time.
   - The best single-signal baseline (meta presence) manages 30.5% and 48.9%.
   - Most of the gain comes from combining who is in each open role with what that player has actually been playing recently.
2. **Picks get less predictable deeper into a Fearless series,** from 48.9% top-5 in game 1 to 43.9% in game 5. The meta baseline falls faster (31.8% → 25.2%).
   - Fearless pushes teams off the meta and into their remaining pools.
   - Player-level history holds up better than the meta does.
3. **Bans become opponent-specific as a series goes on.**
   - In game 1 the model barely beats meta presence on bans (45.2% vs 44.4%); by games 3–5 it leads by 5 to 8 points.
   - Later bans target the opponent's remaining comfort and their history of being banned against, which this model captures and a meta list cannot.
4. **Negative result: the "rank among still-legal champions" features add nothing measurable.**
   - The ablation is within ±0.3 points on every metric.
   - Removing burned champions from the candidate set already captures what Fearless does to the choice.
   - We keep the features in the app because they make the explanation per player readable; the accuracy claims above don't depend on them.

## Limitations

- **Hindsight on roles.** Each pick's role is Leaguepedia's final assignment. During a real draft a flex pick's role is ambiguous until the game starts, so the "open roles" feature has slight hindsight on flex picks.
- **The lineup is assumed known.** The starting five is taken from the game itself, which is true in pro play (lineups are announced) but means substitutions aren't modelled.
- **Patch effects aren't modelled.** They are only absorbed by the 30-day and 45-day windows. Predictions right after a large patch will be worse.
- **Comparison with the literature.** DraftRec (WWW 2022) reports HR@1 of 0.50 on a different task: solo-queue data with full knowledge of each player's history. The numbers aren't comparable.

## In the product

The draft board's "What pros in this seat pick/ban next" panel runs this model live:
- It matches the series' rosters to pro players by handle and computes the features as of the latest data.
- It shows the top six candidates with probabilities, next to these test-set accuracy figures.
- For a roster with no pro history, it still uses meta and role-fit signals and says how many players it matched.
