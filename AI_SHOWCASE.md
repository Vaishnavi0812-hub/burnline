# AI showcase

AI shows up in Burnline in two ways: inside the product, where it must never invent esports facts, and in how the product was built.

## 1. AI inside the product

### Learned models, validated before they were shown

All of these are trained in this repo from real data, with reproducible commands:

| Model | Type | Validation |
|---|---|---|
| Expected objective control (xObj) | Logistic regression on official GRID positions at the objective spawn | Trained before 2026, tested on 3,865 spawns from 2026. AUC 0.783 against 0.720 for gold alone. |
| Next pick/ban forecast | Conditional logit over legal champions, 13 features, rolling no-look-ahead index | Trained on 2025 drafts, tested on all 2,971 2026 drafts. The real pick is in the top 5 48.8% of the time (meta 30.5%). |
| Counter-setup | League take rates by both sides' commit counts, weighted by the opponent's usual commitment | Table built before 2026, scored on 2026 spawns: AUC 0.635 |
| Role assignment for GRID players | Maximum-likelihood ordering over all 120 permutations | Fixes the 58% of team-games where GRID's player order is not role order |

The xObj and forecast accuracy figures are shown in the UI next to their output, so a coach can see how far to trust them.

### A language model only where it helps, and kept to the numbers

The pre-game brief is the one place a large language model is used.
- **Input.** Claude (`claude-opus-5-6`) receives one JSON packet of computed facts: setup findings with n and z, Fearless runway, dependencies and denial targets. It is instructed to cite only those facts.
- **Output.** A structured-output schema keeps it to a fixed shape (priorities, threats, a caution).
- **Fallbacks.** Server-side refusal fallbacks retry on another model if a request is refused. With no credentials, a deterministic template writes the same brief from the same packet.
- **Checking.** The packet is shown beside the brief, so every sentence can be checked against its source number.

We didn't use a language model to "analyse" matches, because it would make up numbers. The numbers come from the models above.

## 2. AI in how Burnline was built

Burnline was built with AI coding agents working from a single brief:

1. **Research.** The agent read the official rules, the 2025 edition, about 20 public Category 2 repositories and the literature (DraftRec, arXiv 2610.33626 on objective setups from broadcast video). From that it chose an open problem: objective-setup scouting from official positional data. See [docs/RESEARCH.md](docs/RESEARCH.md).
2. **Data engineering.** The agent:
   - wrote a streaming zstd parser for GRID's live feed;
   - found from replay screenshots that GRID's player order isn't role order;
   - built a role resolver that corrected 2,004 of 3,444 team-games.
3. **Modelling with honest evaluation.** Every model was set up with a time split before it was tuned. Ideas that failed the test were dropped from the product, and the evidence was kept in the docs:
   - Fearless-rank features didn't improve the forecast, so the product model doesn't use them.
   - Matchup, synergy and champion win rates don't predict later pro winners ([DRAFT_STRENGTH.md](docs/DRAFT_STRENGTH.md)), so they appear as history, not in the score.
4. **Testing.** There are 42 Vitest tests and a JetBrains HTTP Client suite. Screenshots of every screen were taken with a headless browser and reviewed for layout and console errors.

### JetBrains tooling in the repo

- [`.junie/guidelines.md`](.junie/guidelines.md) gives Junie the architecture and the invariants that matter most here:
  - never fabricate data;
  - never commit GRID data;
  - no look-ahead in models.

  Any agent working in the repo, Junie or otherwise, works within them.
- [`.run/`](.run) holds shared run configurations for WebStorm and IntelliJ IDEA.
- [`http/burnline.http`](http/burnline.http) is an end-to-end API suite for the JetBrains HTTP Client.

### Data and privacy rules applied to AI tools

The GRID data licence requires turning on any opt-out of training on or retaining inputs in AI tools. The brief's packet contains only derived statistics, never raw GRID files. Users of the AI brief should run it under an Anthropic organisation configured accordingly.

## 3. Built with Junie

The team's Junie sessions in WebStorm / IntelliJ IDEA, task by task from [.junie/tasks.md](.junie/tasks.md): the prompt, what Junie changed, what was corrected by hand.
