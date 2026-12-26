/**
 * Does the draft predict the winner beyond team strength? And does comfort matter?
 *
 * Chronological pass over public pro games (Leaguepedia, CC BY-SA 3.0). For each game,
 * using only earlier games:
 *   - rolling Elo for team strength;
 *   - draft strength: champion-in-role, lane matchups, same-team synergy (shrunk win rates);
 *   - comfort: how many of the five starters are on one of their 5 most-played champions.
 * Fit on 2025 (after a warm-up), test on 2026. data/pro/strength.json also carries the
 * raw records the draft board shows as context.
 *
 *   npm run pro:strength
 */
import fs from "node:fs";
import path from "node:path";
import {
  DraftIndex,
  ROLES,
  StrengthIndex,
  compFeatures,
  evaluate,
  fitLogistic,
  gameTime,
  predict,
  type Comp,
  type LogisticModel,
  type ProGame,
  type ProSide,
} from "@burnline/engine";

const root = path.resolve(import.meta.dirname, "../..");
const games = (JSON.parse(fs.readFileSync(path.join(root, "data/pro/games.json"), "utf8")) as ProGame[]).sort(
  (a, b) => gameTime(a) - gameTime(b) || a.game - b.game,
);
const WARMUP_END = Date.parse("2025-03-01T00:00:00Z");
const TEST_FROM = Date.parse("2026-01-01T00:00:00Z");
const K = 24;

const elo = new Map<string, number>();
const rating = (t: string) => elo.get(t) ?? 1500;
const strength = new StrengthIndex();
const players = new DraftIndex();

const comp = (s: ProSide): Comp => Object.fromEntries(s.picks.map((p) => [p.role, p.championId]));
const comfortCount = (s: ProSide) =>
  s.picks.filter((p) => {
    const m = players.player.get(`${p.player}|${p.role}`);
    if (!m) return false;
    const top = [...m.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return top.some(([c]) => c === p.championId);
  }).length;

const FEATURES = ["eloDiffPer100", "comfortDiff", "champDiff", "matchupDiff", "synergyDiff"] as const;
interface Row { t: number; match: string; x: number[]; y: number }
const rows: Row[] = [];

let i = 0;
while (i < games.length) {
  const t = gameTime(games[i]!);
  let j = i;
  while (j < games.length && gameTime(games[j]!) === t) j++;
  strength.advance(t);
  players.advance(t);
  const L = strength.get(Number(process.env.SHRINK_SCALE ?? 1));
  const batch = games.slice(i, j);
  for (const g of batch) {
    if (t < WARMUP_END) continue;
    const b = compFeatures(L, comp(g.blue), comp(g.red));
    const r = compFeatures(L, comp(g.red), comp(g.blue));
    rows.push({
      t,
      match: g.matchId,
      x: [(rating(g.blue.team) - rating(g.red.team)) / 100, comfortCount(g.blue) - comfortCount(g.red), b.champ - r.champ, b.matchup - r.matchup, b.synergy - r.synergy],
      y: g.winner === "blue" ? 1 : 0,
    });
  }
  for (const g of batch) {
    strength.add(g);
    players.add(g);
    const ea = 1 / (1 + 10 ** ((rating(g.red.team) - rating(g.blue.team)) / 400));
    const sa = g.winner === "blue" ? 1 : 0;
    elo.set(g.blue.team, rating(g.blue.team) + K * (sa - ea));
    elo.set(g.red.team, rating(g.red.team) - K * (sa - ea));
  }
  i = j;
}

const cols = (names: readonly string[]) => names.map((n) => FEATURES.indexOf(n as (typeof FEATURES)[number]));
const fit = (rs: Row[], names: readonly string[]) => fitLogistic(rs.map((r) => cols(names).map((c) => r.x[c]!)), rs.map((r) => r.y), [...names], { lambda: 1 });
const score = (m: LogisticModel, rs: Row[], names: readonly string[]) => evaluate(rs.map((r) => predict(m, cols(names).map((c) => r.x[c]!))), rs.map((r) => r.y));
/** Coefficients in original feature units. */
const raw = (m: LogisticModel) => Object.fromEntries(m.features.map((f, k) => [f, m.weights[k + 1]! / m.scale[k]!]));

const train = rows.filter((r) => r.t < TEST_FROM);
const test = rows.filter((r) => r.t >= TEST_FROM);
const variants: Record<string, readonly string[]> = {
  "Elo only": ["eloDiffPer100"],
  "Elo + comfort": ["eloDiffPer100", "comfortDiff"],
  "Elo + draft strength": ["eloDiffPer100", "champDiff", "matchupDiff", "synergyDiff"],
  "Draft strength only": ["champDiff", "matchupDiff", "synergyDiff"],
  "Elo + comfort + draft strength": FEATURES,
};
const results: Record<string, { auc: number; logLoss: number; brier: number; accuracy: number; n: number }> = {};
console.log(`Train ${train.length} games (2025-03 → 2025-12), test ${test.length} games (2026)\n`);
console.log("model".padEnd(34), "  AUC   logloss  brier   acc");
for (const [name, f] of Object.entries(variants)) {
  const e = score(fit(train, f), test, f);
  results[name] = { auc: e.auc, logLoss: e.logLoss, brier: e.brier, accuracy: e.accuracy, n: e.n };
  console.log(name.padEnd(34), e.auc.toFixed(3).padStart(6), e.logLoss.toFixed(4).padStart(8), e.brier.toFixed(4).padStart(7), (e.accuracy * 100).toFixed(1).padStart(6));
}

// Bootstrap over series (all games) for coefficient intervals of the full model.
const byMatch = new Map<string, Row[]>();
for (const r of rows) (byMatch.get(r.match) ?? byMatch.set(r.match, []).get(r.match)!).push(r);
const matches = [...byMatch.values()];
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const boots: Array<Record<string, number>> = [];
for (let b = 0; b < 200; b++) {
  const sample: Row[] = [];
  for (let k = 0; k < matches.length; k++) sample.push(...matches[Math.floor(rand() * matches.length)]!);
  boots.push(raw(fit(sample, FEATURES)));
}
const full = fit(rows, FEATURES);
const coef = raw(full);
const ci = Object.fromEntries(
  FEATURES.map((f) => {
    const v = boots.map((b) => b[f]!).sort((a, b) => a - b);
    return [f, [v[Math.floor(0.025 * v.length)]!, v[Math.floor(0.975 * v.length)]!]];
  }),
);
console.log("\nFull-data coefficients (logit per unit) with 95% bootstrap CI:");
for (const f of FEATURES) console.log(" ", f.padEnd(14), coef[f]!.toFixed(3).padStart(7), `[${ci[f]![0].toFixed(3)}, ${ci[f]![1].toFixed(3)}]`);
const comfortPts = 1 / (1 + Math.exp(-coef.comfortDiff!)) - 0.5;
console.log(`\nOne more starter on a top-5 comfort champion: ${(comfortPts * 100).toFixed(1)} win-probability points (even matchup).`);

// Product records: raw pro records as of the latest game, shown as context in the draft board.
const now = gameTime(games[games.length - 1]!);
strength.advance(now);
const records = strength.records();
const out = {
  generatedAt: new Date().toISOString(),
  source: "Leaguepedia pro games (CC BY-SA 3.0)",
  asOf: games[games.length - 1]!.date,
  method:
    "Logistic regression of the blue side's win. Features use only earlier games: rolling Elo (K=24), comfort (starters on one of their 5 most-played champions over 365 days), and draft strength from shrunk win rates (champion in role over 120 days, lane matchups and same-team pairs over 365 days). Trained on 2025-03..2025-12, tested on 2026; coefficients and intervals from all games with a 200-sample series bootstrap.",
  trainGames: train.length,
  testGames: test.length,
  results,
  coefficients: coef,
  coefficients95CI: ci,
  comfortWinPointsPerPlayer: comfortPts,
  records,
};
fs.writeFileSync(path.join(root, "data/pro/strength.json"), JSON.stringify(out));
console.log(`\nWrote data/pro/strength.json (${(fs.statSync(path.join(root, "data/pro/strength.json")).size / 1024).toFixed(0)} KB): ${Object.keys(records.champ).length} champion-roles, ${Object.keys(records.matchup).length} matchups, ${Object.keys(records.synergy).length} pairs`);
