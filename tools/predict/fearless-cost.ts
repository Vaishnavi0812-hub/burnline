/**
 * Does losing comfort champions to Fearless burns cost games?
 *
 * For every game after game 1 of a pro series (Leaguepedia, CC BY-SA 3.0):
 *   - each player's comfort list = their 5 most-played champions in that role over the
 *     365 days before the series (from games strictly before it);
 *   - burnedShare = share of those comfort picks already burned earlier in the series;
 *   - team strength = a rolling Elo over all prior games (plus earlier games in this series).
 * Then a logistic regression of the blue side's win on the Elo difference and the
 * burned-comfort difference, with a bootstrap over series for the confidence interval.
 *
 *   npm run pro:fearless
 */
import fs from "node:fs";
import path from "node:path";
import { DraftIndex, ROLES, evaluate, fitLogistic, gameTime, predict, type ProGame } from "@burnline/engine";

const root = path.resolve(import.meta.dirname, "../..");
const games = (JSON.parse(fs.readFileSync(path.join(root, "data/pro/games.json"), "utf8")) as ProGame[]).sort(
  (a, b) => gameTime(a) - gameTime(b) || a.game - b.game,
);
const START = Date.parse("2025-03-01T00:00:00Z"); // two-month warm-up for comfort lists and Elo
const TOP = 5;
const K = 24;

const elo = new Map<string, number>();
const rating = (t: string) => elo.get(t) ?? 1500;
const index = new DraftIndex();

// Group by series, process series in time order.
const series = new Map<string, ProGame[]>();
for (const g of games) (series.get(g.matchId) ?? series.set(g.matchId, []).get(g.matchId)!).push(g);
const ordered = [...series.values()].sort((a, b) => gameTime(a[0]!) - gameTime(b[0]!));

interface Row {
  match: string;
  game: number;
  x: number[]; // [eloDiff/100, burnedDiff, gameNumber-centred × burnedDiff]
  y: number; // blue won
  burnedBlue: number;
  burnedRed: number;
}
const rows: Row[] = [];

let addedUpTo = 0;
for (const s of ordered) {
  const t0 = gameTime(s[0]!);
  // Index holds every game that started before this series.
  while (addedUpTo < games.length && gameTime(games[addedUpTo]!) < t0) index.add(games[addedUpTo++]!);
  index.advance(t0);
  const comfort = new Map<string, string[]>(); // `${team}|${role}` → top champions of the player who starts game 1
  for (const side of [s[0]!.blue, s[0]!.red])
    for (const p of side.picks) {
      const m = index.player.get(`${p.player}|${p.role}`);
      const top = m ? [...m.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([c]) => c) : [];
      comfort.set(`${side.team}|${p.role}`, top);
    }
  const burned = new Set<string>();
  for (const g of s.sort((a, b) => a.game - b.game)) {
    const lost = (team: string) => {
      let have = 0;
      let gone = 0;
      for (const r of ROLES) {
        const list = comfort.get(`${team}|${r}`) ?? [];
        have += list.length;
        gone += list.filter((c) => burned.has(c)).length;
      }
      return have ? gone / have : 0;
    };
    if (g.game > 1 && t0 >= START) {
      const bb = lost(g.blue.team);
      const br = lost(g.red.team);
      rows.push({
        match: g.matchId,
        game: g.game,
        x: [(rating(g.blue.team) - rating(g.red.team)) / 100, bb - br],
        y: g.winner === "blue" ? 1 : 0,
        burnedBlue: bb,
        burnedRed: br,
      });
    }
    for (const side of [g.blue, g.red]) for (const p of side.picks) burned.add(p.championId);
    // Elo update after the game.
    const ea = 1 / (1 + 10 ** ((rating(g.red.team) - rating(g.blue.team)) / 400));
    const sa = g.winner === "blue" ? 1 : 0;
    elo.set(g.blue.team, rating(g.blue.team) + K * (sa - ea));
    elo.set(g.red.team, rating(g.red.team) - K * (sa - ea));
  }
}

const fit = (rs: Row[]) => fitLogistic(rs.map((r) => r.x), rs.map((r) => r.y), ["eloDiffPer100", "burnedDiff"], { lambda: 1 });
const model = fit(rows);
/** Coefficients in original feature units (the fit standardises inputs). */
const coef = (m: ReturnType<typeof fit>) => m.features.map((_, j) => m.weights[j + 1]! / m.scale[j]!);

// Bootstrap over series for a 95% interval on the burned-comfort coefficient.
const byMatch = new Map<string, Row[]>();
for (const r of rows) (byMatch.get(r.match) ?? byMatch.set(r.match, []).get(r.match)!).push(r);
const matches = [...byMatch.values()];
let seed = 99;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const boot: number[] = [];
for (let b = 0; b < 300; b++) {
  const sample: Row[] = [];
  for (let i = 0; i < matches.length; i++) sample.push(...matches[Math.floor(rand() * matches.length)]!);
  boot.push(coef(fit(sample))[1]!);
}
boot.sort((a, b) => a - b);

const w = coef(model);
const ev = evaluate(rows.map((r) => predict(model, r.x)), rows.map((r) => r.y));
const eloOnly = fitLogistic(rows.map((r) => [r.x[0]!]), rows.map((r) => r.y), ["eloDiffPer100"], { lambda: 1 });
const evElo = evaluate(rows.map((r) => predict(eloOnly, [r.x[0]!])), rows.map((r) => r.y));

// Effect size: change in win probability for an even matchup when one team has lost 20 points more of its comfort.
const p = (d: number) => predict(model, [0, d]);
const effect20 = p(-0.2) - p(0);
// The same effect at the bootstrap interval's ends (even matchup, slope at 0.5 ≈ coefficient / 4).
const effect20CI = [boot[Math.floor(0.025 * boot.length)]!, boot[Math.floor(0.975 * boot.length)]!].map((b) => 1 / (1 + Math.exp(b * 0.2)) - 0.5);

// Descriptive: burned comfort by game number.
const byGame = [2, 3, 4, 5].map((n) => {
  const rs = rows.filter((r) => r.game === n);
  const mean = rs.reduce((a, r) => a + r.burnedBlue + r.burnedRed, 0) / (2 * (rs.length || 1));
  return { game: n, n: rs.length, meanBurnedComfort: +mean.toFixed(3) };
});

const out = {
  generatedAt: new Date().toISOString(),
  source: "Leaguepedia pro games (CC BY-SA 3.0)",
  definition: `Comfort = each starting player's ${TOP} most-played champions in their role over the 365 days before the series. burnedShare = share of the team's comfort picks burned earlier in the series.`,
  games: rows.length,
  series: matches.length,
  coefficients: { eloDiffPer100: w[0], burnedDiff: w[1] },
  burnedDiff95CI: [boot[Math.floor(0.025 * boot.length)], boot[Math.floor(0.975 * boot.length)]],
  winProbGainWhen20ptsLessBurned: effect20,
  winProbGainWhen20ptsLessBurned95CI: effect20CI.sort((a, b) => a - b),
  fit: { withBurn: ev, eloOnly: evElo },
  byGame,
};
fs.writeFileSync(path.join(root, "data/pro/fearless-cost.json"), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
