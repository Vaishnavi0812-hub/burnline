/**
 * Backtest of next-action draft prediction on real pro drafts (Leaguepedia, CC BY-SA 3.0).
 *
 * Every prediction is made with a rolling index that only contains games played
 * before the one being predicted. Train on 2025 drafts (after a two-month warm-up),
 * test on every 2026 draft. Writes data/pro/draft-model.json (weights + results),
 * which is derived from public data and safe to commit.
 *
 *   npm run pro:backtest
 */
import fs from "node:fs";
import path from "node:path";
import {
  DRAFT_FEATURES,
  DraftIndex,
  FEARLESS_FEATURES,
  RankTally,
  draftSteps,
  fitConditionalLogit,
  gameTime,
  rankOf,
  scoreSituation,
  situationFeatures,
  type ChoiceEvent,
  type DraftFeature,
  type DraftModel,
  type ProGame,
} from "@burnline/engine";

const root = path.resolve(import.meta.dirname, "../..");
const games = (JSON.parse(fs.readFileSync(path.join(root, "data/pro/games.json"), "utf8")) as ProGame[]).sort(
  (a, b) => gameTime(a) - gameTime(b) || a.game - b.game,
);

const WARMUP_END = Date.parse("2025-03-01T00:00:00Z");
const TRAIN_END = Date.parse("2026-01-01T00:00:00Z");
const SAMPLE = 9000; // training events per action type
const FULL: DraftFeature[] = [...DRAFT_FEATURES];
const NO_FEARLESS = FULL.filter((f) => !FEARLESS_FEATURES.includes(f));

// Seeded PRNG so the sample (and the published numbers) are reproducible.
let seed = 20261226;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

type Kind = "pick" | "ban";
const phaseOf = (step: number) => (step < 6 ? "ban1" : step < 12 ? "pick1" : step < 16 ? "ban2" : "pick2");

/** One chronological pass. `visit` receives each step with its candidate features, in time order. */
function walk(visit: (e: { t: number; game: ProGame; step: number; type: Kind; X: Float64Array; candidates: string[]; chosen: number }) => void) {
  const index = new DraftIndex();
  const burned = new Map<string, Set<string>>();
  let skipped = 0;
  let i = 0;
  while (i < games.length) {
    // Games at the same timestamp can't see each other.
    const t = gameTime(games[i]!);
    let j = i;
    while (j < games.length && gameTime(games[j]!) === t) j++;
    index.advance(t);
    const all = [...index.champions];
    for (const g of games.slice(i, j)) {
      const used = burned.get(g.matchId) ?? new Set<string>();
      if (t >= WARMUP_END)
        for (const s of draftSteps(g, used)) {
          const candidates = all.filter((c) => !s.situation.unavailable.has(c));
          const chosen = candidates.indexOf(s.actual);
          if (chosen < 0) {
            skipped++;
            continue;
          }
          visit({ t, game: g, step: s.step, type: s.type, X: situationFeatures(index, s.situation, candidates), candidates, chosen });
        }
    }
    for (const g of games.slice(i, j)) {
      index.add(g);
      const used = burned.get(g.matchId) ?? new Set<string>();
      for (const s of [g.blue, g.red]) for (const p of s.picks) used.add(p.championId);
      burned.set(g.matchId, used);
    }
    i = j;
  }
  return skipped;
}

/** Reservoir sample of training events per type. */
function collect(until: number) {
  const pool: Record<Kind, ChoiceEvent[]> = { pick: [], ban: [] };
  const seen: Record<Kind, number> = { pick: 0, ban: 0 };
  walk((e) => {
    if (e.t >= until) return;
    const n = ++seen[e.type];
    const ev = { X: Float32Array.from(e.X), chosen: e.chosen };
    if (pool[e.type].length < SAMPLE) pool[e.type].push(ev);
    else {
      const r = Math.floor(rand() * n);
      if (r < SAMPLE) pool[e.type][r] = ev;
    }
  });
  return { pool, seen };
}

function fit(pool: Record<Kind, ChoiceEvent[]>) {
  return {
    pick: { full: fitConditionalLogit(pool.pick, FULL), noFearless: fitConditionalLogit(pool.pick, NO_FEARLESS) },
    ban: { full: fitConditionalLogit(pool.ban, FULL), noFearless: fitConditionalLogit(pool.ban, NO_FEARLESS) },
  };
}

const t0 = Date.now();
console.log(`Games: ${games.length}, with draft order: ${games.filter((g) => g.order?.length === 20).length}`);

// 1) Train on 2025 drafts only.
const train = collect(TRAIN_END);
console.log(`Train events (2025-03 → 2025-12): ${train.seen.pick} picks, ${train.seen.ban} bans; sampled ${SAMPLE} each`);
const models = fit(train.pool);

// 2) Test on 2026 drafts with the 2025 weights.
const META: DraftModel = { features: ["presence"], weights: [1] };
const comfortModel = (type: Kind): DraftModel =>
  type === "pick" ? { features: ["ownComfort", "presence"], weights: [1, 0.01] } : { features: ["oppComfort", "presence"], weights: [1, 0.01] };
const contenders = (type: Kind) => ({
  "Meta presence (30 days)": META,
  [type === "pick" ? "Own player comfort" : "Opponent player comfort"]: comfortModel(type),
  "Burnline model": models[type].noFearless,
  "Burnline model + Fearless rank features (tested, not adopted)": models[type].full,
});
type Key = string;
const tallies = new Map<Key, RankTally>();
const tally = (k: Key) => tallies.get(k) ?? (tallies.set(k, new RankTally()), tallies.get(k)!);
let testGames = new Set<string>();
const skipped = walk((e) => {
  if (e.t < TRAIN_END) return;
  testGames.add(e.game.id);
  const n = e.candidates.length;
  for (const [name, m] of Object.entries(contenders(e.type))) {
    const p = scoreSituation(m, e.X, n);
    const r = rankOf(p, e.chosen);
    const pr = p[e.chosen]!;
    tally(`${e.type}|${name}|all`).add(r, pr);
    tally(`${e.type}|${name}|game${Math.min(e.game.game, 5)}`).add(r, pr);
    tally(`${e.type}|${name}|${phaseOf(e.step)}`).add(r, pr);
  }
  // Uniform baseline, analytically.
  tally(`${e.type}|Uniform over legal champions|all`).addUniform(n);
});

const results: Record<string, Record<string, Record<string, ReturnType<RankTally["result"]>>>> = {};
for (const [k, v] of tallies) {
  const [type, name, slice] = k.split("|") as [string, string, string];
  ((results[type] ??= {})[name] ??= {})[slice] = v.result();
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(6);
for (const type of ["pick", "ban"] as const) {
  console.log(`\n${type.toUpperCase()}S — 2026 test set`);
  console.log("model".padEnd(44), "  n    top1   top3   top5  top10  logloss");
  for (const [name, s] of Object.entries(results[type]!)) {
    const a = s.all!;
    console.log(name.padEnd(44), String(a.n).padStart(5), pct(a.hit1), pct(a.hit3), pct(a.hit5), pct(a.hit10), a.logLoss.toFixed(3).padStart(7));
  }
  const b = results[type]!["Burnline model"]!;
  console.log("  by game in series (top5):", [1, 2, 3, 4, 5].map((g) => `G${g} ${pct(b[`game${g}`]?.hit5 ?? 0)} (n=${b[`game${g}`]?.n ?? 0})`).join(" · "));
  console.log("  by phase (top5):", ["ban1", "pick1", "ban2", "pick2"].map((p) => `${p} ${b[p] ? pct(b[p]!.hit5) : "—"}`).join(" · "));
}

// 3) Final weights for the product: fit on everything from the warm-up on.
const final = fit(collect(Infinity).pool);
const describe = (m: DraftModel) => Object.fromEntries(m.features.map((f, i) => [f, +m.weights[i]!.toFixed(4)]));
console.log("\nFinal pick weights:", describe(final.pick.noFearless));
console.log("Final ban weights: ", describe(final.ban.noFearless));

const out = {
  generatedAt: new Date().toISOString(),
  source: "Leaguepedia pro drafts (CC BY-SA 3.0), data/pro/games.json",
  method:
    "Conditional logit over legal champions at each draft step. Features come from a rolling index of games strictly before the predicted game. Trained on 2025-03-01..2025-12-31 drafts (reservoir sample), tested on all 2026 drafts.",
  windowsDays: { player: 365, recent: 45, meta: 30, role: 90, team: 180 },
  trainEvents: { ...train.seen, sampledPerType: SAMPLE },
  testGames: testGames.size,
  skippedSteps: skipped,
  results,
  testModels: { pick: { full: describe(models.pick.full), noFearless: describe(models.pick.noFearless) }, ban: { full: describe(models.ban.full), noFearless: describe(models.ban.noFearless) } },
  model: { pick: final.pick.noFearless, ban: final.ban.noFearless },
};
fs.writeFileSync(path.join(root, "data/pro/draft-model.json"), JSON.stringify(out, null, 1));
console.log(`\nWrote data/pro/draft-model.json in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
