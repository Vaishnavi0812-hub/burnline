/**
 * Draft strength from real pro results: champion strength in a role, lane matchups and
 * same-team synergy, each a shrunk win rate on the logit scale.
 *
 * tools/predict/strength.ts tests whether these predict the winners of later games.
 * They don't (2026 AUC 0.49 on their own; see docs/DRAFT_STRENGTH.md), so the product shows
 * the raw records as context and keeps them out of the recommendation score.
 *
 * Shrinkage: rate = (wins + k/2) / (games + k), so a pairing seen twice says almost
 * nothing and one seen fifty times says a lot. Feature = logit(rate).
 */
import type { ProGame, ProSide } from "./pro.js";
import { gameTime } from "./predict.js";
import { ROLES, type Role } from "./types.js";

/** Prior strength (pseudo-games at 50%) for each kind of statistic. */
export const SHRINK = { champ: 20, matchup: 25, synergy: 30 } as const;
/** Rolling windows in days. Champion strength follows the patch cycle; pairings need more data. */
export const STRENGTH_WINDOWS = { champ: 120, pair: 365 } as const;
const DAY = 86_400_000;

const logit = (p: number) => Math.log(p / (1 - p));
const shrunk = (wins: number, games: number, k: number) => logit((wins + k / 2) / (games + k));

type Rec = [games: number, wins: number];
const bump = (m: Map<string, Rec>, k: string, win: boolean, d: number) => {
  const r = m.get(k) ?? [0, 0];
  r[0] += d;
  if (win) r[1] += d;
  m.set(k, r);
};
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Rolling champion / matchup / synergy records over past pro games. */
export class StrengthIndex {
  private games: ProGame[] = [];
  private ptr = { champ: 0, pair: 0 };
  /** `${role}|${champ}` */
  readonly champ = new Map<string, Rec>();
  /** `${role}|${champ}|${opponentChamp}` from the first champion's side */
  readonly matchup = new Map<string, Rec>();
  /** sorted `${a}|${b}` on the same team */
  readonly synergy = new Map<string, Rec>();

  add(g: ProGame) {
    this.games.push(g);
    this.apply(g, 1, "champ");
    this.apply(g, 1, "pair");
  }

  advance(t: number) {
    for (const w of ["champ", "pair"] as const) {
      const cutoff = t - STRENGTH_WINDOWS[w] * DAY;
      while (this.ptr[w] < this.games.length && gameTime(this.games[this.ptr[w]]!) < cutoff) {
        this.apply(this.games[this.ptr[w]]!, -1, w);
        this.ptr[w]++;
      }
    }
  }

  private apply(g: ProGame, d: number, w: "champ" | "pair") {
    const sides: Array<[ProSide, ProSide, boolean]> = [
      [g.blue, g.red, g.winner === "blue"],
      [g.red, g.blue, g.winner === "red"],
    ];
    for (const [s, o, won] of sides) {
      if (w === "champ") {
        for (const p of s.picks) bump(this.champ, `${p.role}|${p.championId}`, won, d);
        continue;
      }
      for (const p of s.picks) {
        const opp = o.picks.find((q) => q.role === p.role);
        if (opp) bump(this.matchup, `${p.role}|${p.championId}|${opp.championId}`, won, d);
      }
      for (let i = 0; i < s.picks.length; i++)
        for (let j = i + 1; j < s.picks.length; j++) bump(this.synergy, pairKey(s.picks[i]!.championId, s.picks[j]!.championId), won, d);
    }
  }

  /** Freeze the current raw records into a compact, serialisable table (entries seen fewer than `minGames` times are dropped). */
  records(minGames = 3): ProRecords {
    const out = (m: Map<string, Rec>) => {
      const o: Record<string, [number, number]> = {};
      for (const [key, [n, w]] of m) if (n >= minGames) o[key] = [n, w];
      return o;
    };
    return { champ: out(this.champ), matchup: out(this.matchup), synergy: out(this.synergy) };
  }

  /** Shrunk-logit lookups against the live counts, for the backtest. `scale` multiplies the shrinkage. */
  get(scale = 1): StrengthLookup {
    const k = { champ: SHRINK.champ * scale, matchup: SHRINK.matchup * scale, synergy: SHRINK.synergy * scale };
    return {
      champ: (role, c) => {
        const r = this.champ.get(`${role}|${c}`);
        return r ? shrunk(r[1], r[0], k.champ) : 0;
      },
      matchup: (role, a, b) => {
        const r = this.matchup.get(`${role}|${a}|${b}`);
        return r ? shrunk(r[1], r[0], k.matchup) : 0;
      },
      synergy: (a, b) => {
        const r = this.synergy.get(pairKey(a, b));
        return r ? shrunk(r[1], r[0], k.synergy) : 0;
      },
    };
  }
}

export interface StrengthLookup {
  champ(role: Role, championId: string): number;
  matchup(role: Role, championId: string, opponentChampionId: string): number;
  synergy(a: string, b: string): number;
}

/** Raw pro records [games, wins]: `${role}|${champ}`, `${role}|${champ}|${opponentChamp}`, sorted `${a}|${b}`. */
export interface ProRecords {
  champ: Record<string, [number, number]>;
  matchup: Record<string, [number, number]>;
  synergy: Record<string, [number, number]>;
}

export const recordKey = { champ: (role: Role, c: string) => `${role}|${c}`, matchup: (role: Role, a: string, b: string) => `${role}|${a}|${b}`, synergy: pairKey };

export type Comp = Partial<Record<Role, string>>;

/** Per-side draft features for a full or partial draft: summed champion strength, lane matchups, synergy pairs. */
export function compFeatures(L: StrengthLookup, ours: Comp, theirs: Comp) {
  let champ = 0;
  let matchup = 0;
  let synergy = 0;
  const champs = Object.values(ours).filter(Boolean) as string[];
  for (const r of ROLES) {
    const c = ours[r];
    if (!c) continue;
    champ += L.champ(r, c);
    const o = theirs[r];
    if (o) matchup += L.matchup(r, c, o);
  }
  for (let i = 0; i < champs.length; i++) for (let j = i + 1; j < champs.length; j++) synergy += L.synergy(champs[i]!, champs[j]!);
  return { champ, matchup, synergy };
}
