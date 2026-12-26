# Research: what has been built, what the judges reward, and the open problem we chose

Last updated 2026-12-26. Sources are linked inline. Where something could not be verified, it says so.

## 1. The 2026 rules, condensed

- **Stage One (pass/fail):** fits the theme and reasonably applies the required JetBrains tools.
- **Stage Two: five criteria, equally weighted.**
  - Technological Implementation
  - Design
  - Potential Impact
  - Quality of the Idea
  - Presentation
- **Tie-breaks** follow that order, so *how thoroughly and skilfully JetBrains tools are used, in a working non-trivial build* is the first tie-breaker.
- **Judging may be assisted by automated AI analysis.** The repo, README and methodology must stand on their own.
- **Category 2 brief:** "Macro Scouting & Draft Management System … eliminates spreadsheet chaos, elevates macro strategy, or accelerates pre-match preparation." The two featured blueprints are an *automated Macro Scouting Tool* and a *Modular Draft Organizer supporting Fearless Draft*.
- **Submission:**
  - a public repository with an OSS licence;
  - committing `.idea` / `.junie` / `.air` is encouraged;
  - a demo video under 3 minutes;
  - a methodology write-up;
  - an `AI_SHOWCASE.md` for the AI-workflow bonus.

## 2. The 2025 edition

From [Cloud9's case study](https://cloud9.gg/case-study/jetbrains-hackathon/):

- 2,293 registrants and 180 submissions.
- Four winners were picked "based on design and usability for Cloud9 staff".
- The only winner named publicly is *Junie's Arcade* (Event Mini Game), which was shown at GDC.

The 2025 project gallery and the JetBrains blog posts block automated reading, so **we could not verify the other winning projects**. We do not guess at them.

The 2026 [press release](https://www.newswire.com/newsroom/en/sports-leisure-and-entertainment/cloud9-and-jetbrains-renew-partnership-bringing-back-skys-the-limit-hack-1244586) quotes JetBrains on developers who "still decide what to build, guide the work, and verify the results". The AI-workflow story should show exactly that.

**Judges.** The Devpost page lists Cloud9 staff, including CEO Jack Etienne and LoL head coach Christian Rivera, alongside JetBrains engineers, including ML Engineer Artem Savelev. The list we could read may be cached from 2025, so treat it as unverified.

What this implies for the build:
- A coach who will actually use it must find it useful.
- An ML engineer will read the modelling, so held-out evaluation is needed, not just claims.

## 3. The field: about 20 public Category 2 entries

A GitHub search on 2026-12-26 found about 20 public Category 2 repositories. Examples:
- [ILOVEYOU0824/cloud9](https://github.com/ILOVEYOU0824/cloud9)
- [kentsmallt/fearless-desk](https://github.com/kentsmallt/fearless-desk)
- [DatBugg/fearless-war-room-c9](https://github.com/DatBugg/fearless-war-room-c9)
- [luemeng520-ops/draftforge](https://github.com/luemeng520-ops/draftforge)
- [serafin829-lgtm/skydraft-cloud9-jetbrains](https://github.com/serafin829-lgtm/skydraft-cloud9-jetbrains)
- [mshew001/cloud9-fearless-draft](https://github.com/mshew001/cloud9-fearless-draft)
- [dwk601/rift-console](https://github.com/dwk601/rift-console)

Almost all of them combine the same three parts:

1. a 20-step Fearless draft board with locks and a win-probability bar;
2. "macro" counted as first-objective rates (first dragon %, first grubs %, gold@15);
3. a markdown coach brief.

**A Fearless draft board on its own will not win on *Quality of the Idea*.** The field is saturated.

## 4. Literature

| Work | What it does | What it leaves open |
|---|---|---|
| [DraftRec, WWW 2022](https://arxiv.org/abs/2204.12750) | Transformer pick recommender on 280k high-elo solo-queue games; HR@1 0.50, outcome accuracy 0.55 | Solo queue only, a single game at a time, no series and no opponent preparation |
| [The Art of Drafting, 2018](https://arxiv.org/abs/1806.10130) | Draft as sequence prediction plus Monte Carlo tree search | Same: one game, no Fearless |
| [Drafting for the Players, 2026](https://arxiv.org/abs/2611.38325) | Player-aware draft value; players raise accuracy from 57.2% to 62.7% | Heroes of the Storm ranked play; the authors note pro play has "prepared strategies" they do not model |
| [Robust Player-Conditional Champion Ranking, 2026](https://arxiv.org/abs/2605.18338) | Interpretable champion recommender | A single case study; warns that win aggregation is not causal |
| [Allocation Before the Clock, 2026](https://arxiv.org/abs/2610.33626) | How pro teams position their five players before neutral objectives; 164 MSI/Worlds 2025 games, 1,516 spawns | Setups had to be **extracted from broadcast video**, because Riot's public timelines give positions only every 60 s. Released as research code; no coach-facing tool. Vision, waves and comms are unobserved. |
| [Sabtan et al., interviews with LoL pro coaches](https://www.researchgate.net/publication/359272054) | How coaches work | Prep is manual; better scouting indices are needed |

## 5. The open problem we chose

> **Objective-setup scouting from official data.** Before every dragon, grubs, herald, baron and Atakhan, pro teams spend 30–90 seconds arranging five players. Coaches plan these setups in detail. Analytics has measured almost none of it, and no tool tells a coach *how this opponent sets up, when they give the objective up, and where that leaves them exposed*.

Why this is now solvable:
- The official GRID starter data for this hackathon carries **all ten player positions with the game clock on every event**. We measured about 800 snapshots per game, against Riot's one every 60 s.
- The same feed carries **objective respawn timers**.
- So, for every objective in 745 LCK/LEC/LTA/LCS series, Burnline can reconstruct each team's setup before the spawn, from official data rather than video.

What Burnline builds on top of that:
1. **Setup reconstruction.**
   - The ten positions at fixed offsets before each spawn or take.
   - Who is committed to the pit.
   - Arrival order.
   - The side-lane players left behind.
2. **Expected objective control (xObj).**
   - A calibrated model of P(team secures the objective) from the pre-spawn state: gold, players alive, who is committed, distance, and soul or baron context.
   - Evaluated on held-out later splits against a gold-only baseline.
3. **Opponent setup fingerprints.**
   - Per team and per objective: the typical formation, commit rate, and give-up rate when behind.
   - **Control over expected**: the objectives taken minus xObj, the "finishing" metric familiar from football analytics.
4. **Fearless series planning.** Our existing engine for the draft side of prep, now fed by real pro champion pools.

Together these cover both Category 2 blueprints in one prep workflow, and the setup analysis is the part nobody else has.

## 6. Data and licensing

| Source | Licence | What we do with it |
|---|---|---|
| [GRID starter data](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter) | Proprietary; hackathon use only | Read in place from `STL_DATA_DIR`; derived caches go to the git-ignored `data/grid/`; **never committed or hosted publicly** |
| Leaguepedia Cargo API | CC BY-SA 3.0 | 5,977 primary-tier pro games, 2025–2026, compiled to `data/pro/` with attribution; safe to publish |
| Riot Data Dragon | Riot developer policy | Champion names and icons, map image |
