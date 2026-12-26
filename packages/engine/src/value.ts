import type { EngineWeights, GameRecord, PoolEntry, Role, Series, Side, Team, Tier } from "./types.js";
import { fearlessLocks, nextStep, openRoles, sideTeam, teamSide, usedInGame, winsNeeded } from "./draft.js";

export const TIER_VALUE: Record<Tier, number> = { S: 1, A: 0.8, B: 0.6, C: 0.4 };
/** Expected comfort of a player on a champion outside their known pool. */
export const OFF_POOL = 0.25;
/** A champion at or above this proficiency counts as a "comfort" pick (B tier). */
export const COMFORT = 0.6;

/**
 * Proficiency of a player on a champion, in [0, 1].
 * Starts from the coach-assessed tier; when an observed record exists it is nudged by a
 * shrunk win rate (Bayesian prior of 50% over 5 games) so tiny samples barely move it.
 */
export function proficiency(entry: PoolEntry): number {
  let v = TIER_VALUE[entry.tier];
  if (entry.games && entry.games > 0) {
    const wins = Math.min(entry.wins ?? 0, entry.games);
    const shrunk = (wins + 2.5) / (entry.games + 5);
    v *= 0.85 + 0.3 * shrunk;
  }
  return Math.max(0, Math.min(1, v));
}

/**
 * Probability that each future game (after the game currently being drafted) is played.
 * Index 0 = the next game after the current one.
 */
export function futureGameWeights(series: Series, pA: number): number[] {
  const need = winsNeeded(series);
  let a = 0;
  let b = 0;
  let decided = 0;
  for (const g of series.games) {
    if (!g.winnerTeamId) continue;
    decided++;
    if (g.winnerTeamId === series.teamAId) a++;
    else b++;
  }
  // distribution over (a,b) score states, starting after decided games, then the current game
  let dist = new Map<string, number>([[`${a},${b}`, 1]]);
  const step = (d: Map<string, number>) => {
    const out = new Map<string, number>();
    for (const [k, p] of d) {
      const [x, y] = k.split(",").map(Number) as [number, number];
      if (x >= need || y >= need) {
        out.set(k, (out.get(k) ?? 0) + p);
        continue;
      }
      const ka = `${x + 1},${y}`;
      const kb = `${x},${y + 1}`;
      out.set(ka, (out.get(ka) ?? 0) + p * pA);
      out.set(kb, (out.get(kb) ?? 0) + p * (1 - pA));
    }
    return out;
  };
  const alive = (d: Map<string, number>) => {
    let s = 0;
    for (const [k, p] of d) {
      const [x, y] = k.split(",").map(Number) as [number, number];
      if (x < need && y < need) s += p;
    }
    return s;
  };
  // current game being drafted is game number decided+1
  const remainingAfterCurrent = series.bestOf - decided - 1;
  const weights: number[] = [];
  dist = step(dist); // resolve the current game
  for (let k = 0; k < remainingAfterCurrent; k++) {
    weights.push(alive(dist));
    dist = step(dist);
  }
  return weights.filter((w) => w > 1e-9);
}

/** F(pool) = sum_k w_k * v_k: expected comfort a player can still bring to future games. */
export function futureValue(sortedDesc: number[], w: number[]): number {
  let s = 0;
  for (let k = 0; k < w.length; k++) s += w[k]! * Math.max(sortedDesc[k] ?? OFF_POOL, OFF_POOL);
  return s;
}

/** Loss in F when champion at index i of a sorted-desc list is removed. O(len(w)). */
export function removalLoss(sortedDesc: number[], i: number, w: number[]): number {
  if (i < 0 || i >= w.length) return 0;
  let loss = 0;
  for (let k = i; k < w.length; k++) {
    const cur = Math.max(sortedDesc[k] ?? OFF_POOL, OFF_POOL);
    const nxt = Math.max(sortedDesc[k + 1] ?? OFF_POOL, OFF_POOL);
    loss += w[k]! * (cur - nxt);
  }
  return loss;
}

export interface PlayerState {
  playerId: string;
  handle: string;
  role: Role;
  /** champion -> proficiency for champions usable in the current game */
  now: Map<string, number>;
  /** sorted desc list of (champion, proficiency) still usable in FUTURE games given picks so far */
  future: Array<{ championId: string; value: number }>;
  open: boolean;
}

export interface TeamState {
  teamId: string;
  side: Side;
  players: PlayerState[];
  /** champion -> players who have it (for O(1) lookups) */
  index: Map<string, PlayerState[]>;
}

export interface DraftContext {
  series: Series;
  game: GameRecord;
  weights: EngineWeights;
  futureWeights: number[];
  teams: Record<string, TeamState>;
  used: Set<string>;
}

function buildTeamState(series: Series, game: GameRecord, team: Team, used: Set<string>): TeamState {
  const side = teamSide(game, team.id);
  const locksNow = fearlessLocks(series, team.id, game.number);
  // Champions that will be locked for this team after the current game ends
  const lockedAfter = new Set(locksNow);
  if (series.fearless !== "off") {
    for (const a of game.actions) {
      if (a.type !== "pick" || !a.championId) continue;
      if (series.fearless === "hard" || sideTeam(game, a.side) === team.id) lockedAfter.add(a.championId);
    }
  }
  const open = new Set(openRoles(game, side));
  const players: PlayerState[] = team.players.map((p) => {
    const now = new Map<string, number>();
    const future: Array<{ championId: string; value: number }> = [];
    for (const e of p.pool) {
      const v = proficiency(e);
      if (!locksNow.has(e.championId) && !used.has(e.championId)) now.set(e.championId, v);
      if (!lockedAfter.has(e.championId)) future.push({ championId: e.championId, value: v });
    }
    future.sort((x, y) => y.value - x.value);
    return { playerId: p.id, handle: p.handle, role: p.role, now, future, open: open.has(p.role) };
  });
  const index = new Map<string, PlayerState[]>();
  for (const ps of players) for (const c of ps.future.map((f) => f.championId).concat([...ps.now.keys()])) {
    const arr = index.get(c) ?? [];
    if (!arr.includes(ps)) arr.push(ps);
    index.set(c, arr);
  }
  return { teamId: team.id, side, players, index };
}

export function buildContext(series: Series, game: GameRecord, teams: Team[], weights: EngineWeights): DraftContext {
  const used = usedInGame(game);
  const byId = Object.fromEntries(teams.map((t) => [t.id, t]));
  const ta = byId[series.teamAId];
  const tb = byId[series.teamBId];
  if (!ta || !tb) throw new Error("Both series teams must be provided");
  const pA = weights.winProbability;
  return {
    series,
    game,
    weights,
    futureWeights: series.fearless === "off" ? [] : futureGameWeights(series, pA),
    teams: {
      [ta.id]: buildTeamState(series, game, ta, used),
      [tb.id]: buildTeamState(series, game, tb, used),
    },
    used,
  };
}

/** Best (player, value) for a team on a champion right now, among open roles. */
export function bestNow(ts: TeamState, championId: string, excludeChampion?: string) {
  let best: { player: PlayerState; value: number } | null = null;
  for (const p of ts.index.get(championId) ?? []) {
    if (!p.open) continue;
    if (excludeChampion === championId) continue;
    const v = p.now.get(championId);
    if (v === undefined) continue;
    if (!best || v > best.value) best = { player: p, value: v };
  }
  return best;
}

/** A player's best available value now, excluding one champion. */
export function playerBestExcluding(p: PlayerState, excluded: string): number {
  let best = OFF_POOL;
  for (const [c, v] of p.now) if (c !== excluded && v > best) best = v;
  return best;
}

/**
 * How much a team loses in THIS game if `championId` disappears: for each open player who has it,
 * the drop from that champion to their next-best option. We take the max (one champion can only be
 * played once).
 */
export function marginalNow(ts: TeamState, championId: string): { value: number; player?: PlayerState } {
  let best = { value: 0 } as { value: number; player?: PlayerState };
  for (const p of ts.index.get(championId) ?? []) {
    if (!p.open) continue;
    const v = p.now.get(championId);
    if (v === undefined) continue;
    const drop = Math.max(0, v - playerBestExcluding(p, championId));
    if (drop > best.value) best = { value: drop, player: p };
  }
  return best;
}

/** How much a team's expected future comfort drops if `championId` is burned. */
export function futureLoss(ts: TeamState, championId: string, w: number[]): { value: number; worst?: PlayerState } {
  let total = 0;
  let worst: PlayerState | undefined;
  let worstVal = 0;
  for (const p of ts.index.get(championId) ?? []) {
    const i = p.future.findIndex((f) => f.championId === championId);
    if (i < 0) continue;
    const l = removalLoss(
      p.future.map((f) => f.value),
      i,
      w,
    );
    total += l;
    if (l > worstVal) {
      worstVal = l;
      worst = p;
    }
  }
  return { value: total, worst };
}

export function actingTeamId(ctx: DraftContext): string | null {
  const s = nextStep(ctx.game);
  return s ? sideTeam(ctx.game, s.side) : null;
}
