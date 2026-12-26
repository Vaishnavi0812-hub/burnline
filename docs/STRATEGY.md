# Strategy notes (internal)

Research and decision record behind Burnline. Dated 2026-12-26.

## 1. What the competition asks for

The Devpost site (cloud9.devpost.com) blocks automated fetching, so the facts below come from secondary sources that summarise it. **Verify each item on the official rules page before submitting.**

| Item | Finding | Source |
|---|---|---|
| Dates | Open Nov 17 2026 → submissions due **Jan 12 2027, 11:00 AM PT**; judging Jan 27–Feb 3; winners ~Feb 8 2027 | USC Viterbi, StartupGrantsIndia |
| Categories | 1) VALORANT / Game Changers: tactical scouting, utility placement, operator profiler · 2) **LoL: macro scouting & draft management, including Fearless Draft** · 3) Event mini game (Rider recommended) | USC Viterbi, StartupGrantsIndia |
| Bonus | Best AI-Powered Workflow Story (JetBrains Air / Junie) | USC Viterbi, StartupGrantsIndia |
| Prizes | $25k total: per category $6,000 + GDC trip + JetBrains All Products Pack; runner-up $2,000; bonus $1,000 | StartupGrantsIndia |
| Judging | Technological implementation (incl. JetBrains tool use), design, potential impact, quality of idea, presentation. **No weights published** (2025 edition: equally weighted) | StartupGrantsIndia, 2025 Devpost rules |
| Must | Build or significantly update a working app with ≥1 JetBrains IDE/tool; public repo with OSI licence; demo; ≤3-min video; description of JetBrains tools used | StartupGrantsIndia |
| Data | GRID official LoL/VALORANT data available but **optional**; Riot API reportedly allowed alongside | USC, GitHub issue (second-hand) |
| Discord (unverified) | Committing `.junie/`, `.run/` encouraged as evidence of tool use; Junie not mandatory | GitHub issue pth3231/sky-the-limit-2026#18 |

**Unknowns to confirm:** exact judging weights, whether the 3-min limit is strict, GRID access procedure, whether a hosted demo is required or a runnable repo suffices.

Sources: [JetBrains blog](https://blog.jetbrains.com/blog/2026/11/17/sky-s-the-limit-the-cloud9-jetbrains-global-hackathon-is-back/) (unreadable by fetcher), [USC Viterbi](https://viterbicareers.usc.edu/cloud9-x-jetbrains-skys-the-limit-hackathon-2026/), [StartupGrantsIndia](https://www.startupgrantsindia.com/cloud9-jetbrains-hackathon-2026), [2025 rules](https://cloud9-25.devpost.com/rules), [Riot: Fearless Draft takes over 2025](https://www.leagueoflegends.com/en-us/news/fearless-draft-takes-over-2025/).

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

### Why #1
* **It matches the brief exactly.** Category 2 names Fearless Draft. Fearless creates a new planning problem across the whole series, and per-game tools ignore it.
* **It isn't crowded.** Public repos from this edition are single-game draft rooms or draft mini-games. Nobody we found models burn cost and steal risk across games.
* **It holds up without private data.** The value model works on coach-entered pools, which is how staffs already track pools. GRID improves it but isn't required. Demo data is fictional and labelled.
* **Technical depth is visible:** exact future-value maths, a probability DP for game weights, a seeded Monte Carlo simulator, explainable decomposition, and a shared engine running in both the browser and the server.
* **Cloud9 value:** usable before the next match (pool allocation across a Bo5) and during it (live board). This mirrors the USC framing: "tools real Cloud9 coaches could use before their next match."
* **Reusable for the mini-game:** concept #10 could later reuse the engine as an opponent.

## 3. Judge-level self-assessment

Strengths
* One clear thesis ("every pick burns") carried through the landing page, the model, the visuals and the brief.
* Explainability: every score decomposes into four components with reasons, and the weights are user-tunable.
* Honesty: data-provenance pills, fictional-demo labels, a deterministic brief fallback, and GRID marked unverified.
* Engineering: strict TypeScript, 27 unit/API tests, plus a 12-request JetBrains HTTP Client suite that runs green via `ijhttp`.

Weaknesses and what would beat us
1. **No real pro data in the demo.** A competitor with GRID-verified pools would feel more real. → Get a GRID key, verify `grid.ts`, and import a real opponent before recording the demo.
2. **Comfort-only model.** No matchup or synergy terms. → Future: a matchup prior from GRID drafts (team-composition win rates).
3. **JetBrains evidence depends on actual IDE use.** The repo has `.junie/`, `.run/` and the HTTP suite, but the team must build and iterate in a JetBrains IDE (WebStorm/IntelliJ + Junie) and say so honestly in the submission. That is also the content for the AI-workflow bonus.
4. **Simulation outcome model is simple.** It is explicitly framed as pool erosion, not match prediction.
5. **No auth / multi-tenant.** Fine for a staff tool on a private network; mention it in the roadmap.

## 4. Next steps before submission (owner: team)
1. (Done) Replaced the unverified live-GRID adapter with the official GRID hackathon files plus Leaguepedia pro data.
2. Configure Anthropic credentials and check Claude brief quality on a real series.
3. Do the remaining development inside WebStorm/IntelliJ with Junie; keep `.junie/` and `.run/` committed.
4. Record the demo: landing → demo series → draft G1 with recs → record result → plan tab steal risk → scouting denial targets → brief.
