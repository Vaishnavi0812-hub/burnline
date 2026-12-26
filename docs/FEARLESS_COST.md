# How fast Fearless burns through a team's comfort, and what it costs

These results come from public pro games (Leaguepedia, CC BY-SA 3.0). To reproduce them, run `npm run pro:fearless`, which writes `data/pro/fearless-cost.json`.

## Definitions

- **Comfort list.** For each starting player, their 5 most-played champions in their role over the 365 days before the series. This uses only games played before the series.
- **Burned comfort.** The share of the team's 25 comfort picks already picked by *either* team earlier in the series (hard Fearless).
- **Sample.** Every game after game 1 of a series that started on or after 2025-03-01: 3,218 games in 1,818 series.

## 1. Comfort erosion is large

| Game in series | Games | Comfort already burned |
|---|---|---|
| 2 | 1,817 | 20.2% |
| 3 | 1,010 | 37.9% |
| 4 | 278 | 53.2% |
| 5 | 113 | **64.6%** |

By game 5 of a Fearless Bo5, about two-thirds of each team's top-5 comfort champions are gone. This is the problem Burnline's series plan is built for.

## 2. The cost in wins is small and not yet distinguishable from zero

**Method.**
- A logistic regression of the blue side's win on two inputs:
  - the Elo difference (a rolling Elo over all prior games, including earlier games in the same series);
  - the difference in burned comfort.
- A 300-sample bootstrap over series gives the interval.

**Results.**

| Model | AUC | Log loss |
|---|---|---|
| Elo only | 0.670 | 0.6458 |
| Elo + burned-comfort difference | 0.670 | 0.6456 |

- **Effect size.** For an even matchup, a team with 20 percentage points *less* of its comfort burned wins **2.0 points more often**. The 95% bootstrap interval runs from −1.5 to +5.2 points.

**Reading.**
- The sign is the expected one, but with about 3,200 games we cannot rule out zero.
- **Teams may already be adapting.** Pros adjust: a team running low on comfort picks drafts differently, and the [draft-prediction backtest](DRAFT_PREDICTION.md) shows their picks become less predictable from the meta as the series goes on.
- **The data can't isolate good planning.** Its value, keeping the right champions for the right game, isn't something observational data can isolate. A well-managed team and a badly managed one with the same burned share look identical here.

We report this as it is. Burnline doesn't claim that burns lose games by some fixed amount. It shows the erosion, simulates it for your specific pools, and leaves the trade-off to the staff.
