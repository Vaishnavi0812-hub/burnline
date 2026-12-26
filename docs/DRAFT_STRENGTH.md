# Do matchup, synergy and comfort stats predict pro game winners?

Most draft tools score picks with champion win rates, lane-matchup tables and synergy pairs. Before building any of that into Burnline's recommendation score, we tested whether those numbers predict the winners of **later** pro games.

**Short answer: they don't.** Team strength does. Burnline therefore shows matchup and synergy records as clearly labelled history on the draft board, and keeps them out of the score.

To reproduce: `npm run pro:strength`, which writes `data/pro/strength.json`. The data is public pro games from Leaguepedia, CC BY-SA 3.0.

## Setup

**Order of processing.** Games are processed in date order. Each game's features use **only earlier games**:

| Feature | Definition |
|---|---|
| Team strength | Rolling Elo (K = 24) over all earlier pro games |
| Comfort | How many of the five starters are on one of their 5 most-played champions in their role over the previous 365 days. The feature is the blue count minus the red count. |
| Champion strength | Shrunk win rate of the champion in that role over the previous 120 days, on the logit scale. Shrinkage is `(wins + 10) / (games + 20)`. |
| Lane matchup | Shrunk win rate of the champion against the opponent's champion in the same role, over 365 days (k = 25) |
| Synergy | Shrunk win rate of each same-team champion pair, over 365 days (k = 30) |

**Train and test.**
- **Train:** a logistic regression for the blue side winning, fitted on 2,350 games from March to December 2025.
- **Test:** 3,152 games from 2026.

## Results on 2026 games

| Model | AUC | Log loss | Accuracy |
|---|---|---|---|
| Elo only | **0.663** | **0.6503** | 62.3% |
| Elo + comfort | 0.663 | 0.6503 | 62.3% |
| Elo + champion, matchup and synergy strength | 0.657 | 0.6547 | 61.5% |
| Champion, matchup and synergy strength only | 0.491 | 0.6942 | 52.0% |
| Elo + comfort + draft strength | 0.657 | 0.6547 | 61.5% |

**Robustness.** Making the shrinkage 4× and 15× stronger gives the same picture: draft strength alone scores 0.490 and 0.492 AUC.

**Coefficients on all games** (logit per unit, with a 95% bootstrap interval over 200 resamples of series):

| Feature | Coefficient | 95% CI |
|---|---|---|
| Elo difference (per 100) | 0.527 | 0.512 – 0.580 |
| Comfort difference (per starter) | 0.014 | −0.033 – 0.040 |
| Champion strength | 0.082 | 0.032 – 0.181 |
| Lane matchup | −0.026 | −0.119 – −0.002 |
| Synergy | 0.031 | −0.001 – 0.092 |

## What this means

1. **Team strength dominates pro results.** A 100-point Elo edge is worth about 13 win-probability points.
2. **Past champion, matchup and synergy win rates don't carry forward to later pro games.** On their own they score at coin-flip level on 2026 games, and adding them to Elo makes predictions slightly *worse*.
   - Within the training years, champion strength shows a small positive association. Out of sample it disappears.
   - The lane-matchup coefficient is slightly negative, consistent with balance patches pulling yesterday's winners back.
   - Pro drafts are also close to balanced: both teams draft competently, so neither composition is usually much stronger.
3. **Comfort doesn't decide games on its own either.** One more starter on a top-5 comfort champion is worth about 0.4 win-probability points, and the interval includes zero. Pros play their comfort picks when those picks fit the draft, and their other picks are not much worse.

## How Burnline uses this

- **The recommendation score** has no win-rate, matchup or synergy terms; the evidence says they would add noise. It values what Fearless actually changes:
  - which options each player keeps for later games;
  - what a pick denies the opponent now and for the rest of the series.
- **The draft board** shows each recommended pick's raw pro record as context. Examples: "6–4 vs Gnar", "9–3 with Vi", "23 games in pro top". The tooltip says these are history, not predictions.
- **The predictive part of the draft side** is the next-pick and next-ban forecast. It is tested in [DRAFT_PREDICTION.md](DRAFT_PREDICTION.md) and beats the meta baseline by 18 points in top-5 accuracy.
