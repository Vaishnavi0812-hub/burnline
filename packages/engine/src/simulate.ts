import type { EngineWeights, GameRecord, Series, Team } from "./types.js";
import { createNextGame, fearlessLocks, isSeriesOver, nextStep, openRoles, sideTeam, usedInGame } from "./draft.js";
import { buildContext, COMFORT, OFF_POOL, proficiency } from "./value.js";
import { recommend } from "./recommend.js";

export interface SimulationOptions {
  iterations: number;
  seed: number;
  /** Softmax temperature over recommendation scores: lower = teams draft more "optimally". */
  temperature: number;
  /** How strongly draft comfort shifts the game win probability. */
  comfortImpact: number;
}

export const DEFAULT_SIM: SimulationOptions = { iterations: 300, seed: 9, temperature: 0.12, comfortImpact: 0.3 };

export interface PlayerProjection {
  playerId: string;
  handle: string;
  role: string;
  teamId: string;
  /** per future game number: probability the player starts that game with no comfort (>= B tier) pick left */
  exhaustion: Record<number, number>;
  /** per game number: expected comfort of what they actually played */
  comfort: Record<number, number>;
  /** per game number: most likely champions (top 3) with probability */
  likely: Record<number, Array<{ championId: string; p: number }>>;
}

export interface ChampionRisk {
  championId: string;
  playerHandle: string;
  role: string;
  value: number;
  /** Probability the opponent picks it (burning it for us under hard Fearless) before we do. */
  stolen: number;
  /** Probability we end up playing it in the series. */
  used: number;
  /** Mean game number in which we use it, when we do. */
  meanGame: number | null;
}

export interface SimulationResult {
  iterations: number;
  seed: number;
  teamAWinRate: number;
  /** probability each game number is played */
  gamePlayed: Record<number, number>;
  /** expected draft comfort per team per game */
  teamComfort: Record<string, Record<number, number>>;
  players: PlayerProjection[];
  /** Comfort champions of team A ranked by steal risk */
  risks: ChampionRisk[];
  elapsedMs: number;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softmaxPick<T extends { score: number }>(items: T[], temp: number, rnd: () => number): T | undefined {
  if (!items.length) return undefined;
  const top = items.slice(0, 8);
  const max = top[0]!.score;
  const ws = top.map((i) => Math.exp((i.score - max) / Math.max(temp, 1e-3)));
  const sum = ws.reduce((a, b) => a + b, 0);
  let r = rnd() * sum;
  for (let i = 0; i < top.length; i++) {
    r -= ws[i]!;
    if (r <= 0) return top[i];
  }
  return top[top.length - 1];
}

/**
 * Monte Carlo simulation of the rest of a Fearless series. Both teams draft with the same
 * value model (from their own perspective) plus softmax noise; game outcomes are drawn from the
 * base win probability, shifted by the comfort difference of the two drafts.
 */
export function simulateSeries(
  series: Series,
  teams: Team[],
  weights: EngineWeights,
  allChampionIds: string[],
  opts: Partial<SimulationOptions> = {},
): SimulationResult {
  const o = { ...DEFAULT_SIM, ...opts };
  const t0 = Date.now();
  const rnd = mulberry32(o.seed);
  const teamById = Object.fromEntries(teams.map((t) => [t.id, t]));
  const profByPlayer = new Map<string, Map<string, number>>();
  const playerTeam = new Map<string, string>();
  for (const t of teams)
    for (const p of t.players) {
      profByPlayer.set(p.id, new Map(p.pool.map((e) => [e.championId, proficiency(e)])));
      playerTeam.set(p.id, t.id);
    }

  const gamePlayed: Record<number, number> = {};
  const teamComfortSum: Record<string, Record<number, number>> = { [series.teamAId]: {}, [series.teamBId]: {} };
  const exhaust: Record<string, Record<number, number>> = {};
  const comfortSum: Record<string, Record<number, number>> = {};
  const champCount: Record<string, Record<number, Map<string, number>>> = {};
  let aWins = 0;

  // Steal tracking for team A comfort champions still alive at the start
  const teamA = teamById[series.teamAId]!;
  const startGameNumber = (() => {
    const last = series.games[series.games.length - 1];
    return last && !last.winnerTeamId ? last.number : series.games.length + 1;
  })();
  const locksA = fearlessLocks(series, teamA.id, startGameNumber);
  const watch = new Map<string, { handle: string; role: string; value: number; stolen: number; used: number; gameSum: number }>();
  for (const p of teamA.players)
    for (const e of p.pool) {
      const v = proficiency(e);
      if (v >= COMFORT && !locksA.has(e.championId)) {
        const prev = watch.get(e.championId);
        if (!prev || prev.value < v) watch.set(e.championId, { handle: p.handle, role: p.role, value: v, stolen: 0, used: 0, gameSum: 0 });
      }
    }

  for (let it = 0; it < o.iterations; it++) {
    const s: Series = { ...series, games: series.games.map((g) => ({ ...g, actions: [...g.actions] })) };
    const seenStolen = new Set<string>();
    const seenUsed = new Set<string>();
    let guard = 0;
    while (!isSeriesOver(s) && s.games.length <= s.bestOf && guard++ < 10) {
      let game = s.games[s.games.length - 1];
      if (!game || game.winnerTeamId) {
        if (s.games.length >= s.bestOf) break;
        game = createNextGame(s);
        s.games.push(game);
      }
      const g: GameRecord = game;
      gamePlayed[g.number] = (gamePlayed[g.number] ?? 0) + 1;

      // exhaustion check at game start (only for games not yet started)
      if (g.actions.length === 0) {
        for (const t of [s.teamAId, s.teamBId]) {
          const locks = fearlessLocks(s, t, g.number);
          for (const p of teamById[t]!.players) {
            const prof = profByPlayer.get(p.id)!;
            let best = 0;
            for (const [c, v] of prof) if (!locks.has(c) && v > best) best = v;
            const ex = (exhaust[p.id] ??= {});
            if (best < COMFORT) ex[g.number] = (ex[g.number] ?? 0) + 1;
          }
        }
      }

      while (nextStep(g)) {
        const step = nextStep(g)!;
        const actor = sideTeam(g, step.side);
        const ctx = buildContext(s, g, teams, weights);
        const recs = recommend(ctx, 8, actor);
        const choice = softmaxPick(recs, o.temperature, rnd);
        if (choice) {
          g.actions.push({ step: step.index, type: step.type, side: step.side, championId: choice.championId, role: choice.role });
        } else if (step.type === "ban") {
          g.actions.push({ step: step.index, type: "ban", side: step.side, championId: "" });
        } else {
          // Off-pool fallback: any legal champion
          const used = usedInGame(g);
          const locks = fearlessLocks(s, actor, g.number);
          const legal = allChampionIds.filter((c) => !used.has(c) && !locks.has(c));
          const c = legal[Math.floor(rnd() * legal.length)] ?? "";
          const role = openRoles(g, step.side)[0];
          g.actions.push({ step: step.index, type: "pick", side: step.side, championId: c, role });
        }
      }

      // Evaluate draft comfort
      const comfort: Record<string, number> = {};
      for (const t of [s.teamAId, s.teamBId]) {
        const side = g.blueTeamId === t ? "blue" : "red";
        let sum = 0;
        for (const a of g.actions) {
          if (a.type !== "pick" || a.side !== side) continue;
          const player = teamById[t]!.players.find((p) => p.role === a.role);
          const v = player ? profByPlayer.get(player.id)!.get(a.championId) ?? OFF_POOL : OFF_POOL;
          sum += v;
          if (player) {
            const cs = (comfortSum[player.id] ??= {});
            cs[g.number] = (cs[g.number] ?? 0) + v;
            const cc = ((champCount[player.id] ??= {})[g.number] ??= new Map());
            cc.set(a.championId, (cc.get(a.championId) ?? 0) + 1);
          }
          if (watch.has(a.championId)) {
            if (t === s.teamAId) {
              if (!seenUsed.has(a.championId) && !seenStolen.has(a.championId)) {
                seenUsed.add(a.championId);
                watch.get(a.championId)!.gameSum += g.number;
              }
            } else if (s.fearless === "hard" && !seenUsed.has(a.championId)) seenStolen.add(a.championId);
          }
        }
        comfort[t] = sum / 5;
        const tc = teamComfortSum[t]!;
        tc[g.number] = (tc[g.number] ?? 0) + comfort[t]!;
      }
      const pGame = Math.min(0.95, Math.max(0.05, weights.winProbability + o.comfortImpact * (comfort[s.teamAId]! - comfort[s.teamBId]!)));
      g.winnerTeamId = rnd() < pGame ? s.teamAId : s.teamBId;
    }
    const score = s.games.filter((g) => g.winnerTeamId === s.teamAId).length;
    if (score >= Math.floor(s.bestOf / 2) + 1) aWins++;
    for (const c of seenUsed) watch.get(c)!.used++;
    for (const c of seenStolen) watch.get(c)!.stolen++;
  }

  const N = o.iterations;
  const played: Record<number, number> = {};
  for (const [k, v] of Object.entries(gamePlayed)) played[+k] = v / N;
  const teamComfort: Record<string, Record<number, number>> = {};
  for (const [t, m] of Object.entries(teamComfortSum)) {
    teamComfort[t] = {};
    for (const [k, v] of Object.entries(m)) teamComfort[t]![+k] = v / (gamePlayed[+k] ?? 1);
  }
  const players: PlayerProjection[] = [];
  for (const t of teams)
    for (const p of t.players) {
      const ex: Record<number, number> = {};
      const cf: Record<number, number> = {};
      const lk: Record<number, Array<{ championId: string; p: number }>> = {};
      for (const k of Object.keys(gamePlayed).map(Number)) {
        const n = gamePlayed[k]!;
        ex[k] = (exhaust[p.id]?.[k] ?? 0) / n;
        cf[k] = (comfortSum[p.id]?.[k] ?? 0) / n;
        const cc = champCount[p.id]?.[k];
        lk[k] = cc
          ? [...cc.entries()]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 3)
              .map(([championId, c]) => ({ championId, p: c / n }))
          : [];
      }
      players.push({ playerId: p.id, handle: p.handle, role: p.role, teamId: t.id, exhaustion: ex, comfort: cf, likely: lk });
    }
  const risks: ChampionRisk[] = [...watch.entries()]
    .map(([championId, w]) => ({
      championId,
      playerHandle: w.handle,
      role: w.role,
      value: w.value,
      stolen: w.stolen / N,
      used: w.used / N,
      meanGame: w.used ? w.gameSum / w.used : null,
    }))
    .sort((a, b) => b.stolen * b.value - a.stolen * a.value);

  return { iterations: N, seed: o.seed, teamAWinRate: aWins / N, gamePlayed: played, teamComfort, players, risks, elapsedMs: Date.now() - t0 };
}
