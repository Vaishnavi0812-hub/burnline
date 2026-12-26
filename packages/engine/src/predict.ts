/**
 * Next-action prediction for pro drafts: which champion will this team pick or ban next?
 *
 * A conditional-logit model ranks every legal champion. Its inputs come from a
 * rolling index over past pro games, so a prediction for a game played on day d
 * only ever sees games before d. Features cover the drafting team's own players
 * (comfort, share, rank among their still-legal champions), the same for the
 * opponent (bans target them; picks can steal from them), open-role fit, the
 * recent meta, and the team's own pick and ban habits.
 *
 * The "rank among still-legal champions" features are the Fearless-specific part:
 * deep in a series a player's best remaining champion matters, not their best one.
 */
import type { ProGame, ProSide } from "./pro.js";
import { ROLES, type Role } from "./types.js";

export const DRAFT_FEATURES = [
  "ownComfort",
  "ownShare",
  "ownRank",
  "ownRoleFit",
  "oppComfort",
  "oppShare",
  "oppRank",
  "oppRoleFit",
  "presence",
  "teamPickRate",
  "teamBanRate",
  "ownRecent",
  "oppRecent",
  "oppTeamPickRate",
  "bannedVsOpp",
] as const;
export type DraftFeature = (typeof DRAFT_FEATURES)[number];
/** Features that know which champions are already gone (Fearless + this game). Dropped in the ablation. */
export const FEARLESS_FEATURES: DraftFeature[] = ["ownRank", "oppRank"];

/** Window lengths, in days, for each family of counts. */
export const WINDOWS = { player: 365, recent: 45, meta: 30, role: 90, team: 180 } as const;
type WindowName = keyof typeof WINDOWS;
const DAY = 86_400_000;
const NO_RANK = 30;

export const gameTime = (g: Pick<ProGame, "date">) => Date.parse(g.date.replace(" ", "T") + "Z");

/** Time-aware counts over past pro games. Feed games in date order with add(); call advance(t) before asking about time t. */
export class DraftIndex {
  private games: ProGame[] = [];
  private ptr: Record<WindowName, number> = { player: 0, recent: 0, meta: 0, role: 0, team: 0 };
  /** `${player}|${role}` → champion → games */
  readonly player = new Map<string, Map<string, number>>();
  readonly playerTotal = new Map<string, number>();
  /** Same as `player`, over the recent window only. */
  readonly recent = new Map<string, Map<string, number>>();
  readonly presence = new Map<string, number>();
  metaGames = 0;
  readonly champRole = new Map<string, number[]>();
  readonly teamPick = new Map<string, number>();
  readonly teamBan = new Map<string, number>();
  readonly teamGames = new Map<string, number>();
  /** `${team}|${champ}`: times the champion was banned by the other side in this team's games. */
  readonly bannedAgainst = new Map<string, number>();
  readonly champions = new Set<string>();

  add(g: ProGame) {
    this.games.push(g);
    for (const w of Object.keys(WINDOWS) as WindowName[]) this.apply(g, 1, w);
  }

  /** Expire everything older than each window, relative to time t (ms). */
  advance(t: number) {
    for (const w of Object.keys(WINDOWS) as WindowName[]) {
      const cutoff = t - WINDOWS[w] * DAY;
      while (this.ptr[w] < this.games.length && gameTime(this.games[this.ptr[w]]!) < cutoff) {
        this.apply(this.games[this.ptr[w]]!, -1, w);
        this.ptr[w]++;
      }
    }
  }

  private apply(g: ProGame, d: number, w: WindowName) {
    const sides: ProSide[] = [g.blue, g.red];
    if (w === "player") {
      for (const s of sides)
        for (const p of s.picks) {
          const k = `${p.player}|${p.role}`;
          let m = this.player.get(k);
          if (!m) this.player.set(k, (m = new Map()));
          m.set(p.championId, (m.get(p.championId) ?? 0) + d);
          this.playerTotal.set(k, (this.playerTotal.get(k) ?? 0) + d);
          this.champions.add(p.championId);
        }
    } else if (w === "recent") {
      for (const s of sides)
        for (const p of s.picks) {
          const k = `${p.player}|${p.role}`;
          let m = this.recent.get(k);
          if (!m) this.recent.set(k, (m = new Map()));
          m.set(p.championId, (m.get(p.championId) ?? 0) + d);
        }
    } else if (w === "meta") {
      this.metaGames += d;
      const seen = new Set<string>();
      for (const s of sides) {
        for (const p of s.picks) seen.add(p.championId);
        for (const b of s.bans) seen.add(b);
      }
      for (const c of seen) {
        this.presence.set(c, (this.presence.get(c) ?? 0) + d);
        this.champions.add(c);
      }
    } else if (w === "role") {
      for (const s of sides)
        for (const p of s.picks) {
          let r = this.champRole.get(p.championId);
          if (!r) this.champRole.set(p.championId, (r = [0, 0, 0, 0, 0]));
          r[ROLES.indexOf(p.role)]! += d;
        }
    } else {
      for (const s of sides) {
        this.teamGames.set(s.team, (this.teamGames.get(s.team) ?? 0) + d);
        for (const p of s.picks) this.teamPick.set(`${s.team}|${p.championId}`, (this.teamPick.get(`${s.team}|${p.championId}`) ?? 0) + d);
        for (const b of s.bans) this.teamBan.set(`${s.team}|${b}`, (this.teamBan.get(`${s.team}|${b}`) ?? 0) + d);
      }
      for (const [s, o] of [[g.blue, g.red], [g.red, g.blue]] as const)
        for (const b of o.bans) this.bannedAgainst.set(`${s.team}|${b}`, (this.bannedAgainst.get(`${s.team}|${b}`) ?? 0) + d);
    }
  }
}

/** One team's view at one draft step. */
export interface DraftSituation {
  team: string;
  opponent: string;
  /** Player handle per role (from the announced lineup). */
  ownPlayers: Partial<Record<Role, string>>;
  oppPlayers: Partial<Record<Role, string>>;
  /** Roles each team has already filled in this game. */
  ownFilled: Role[];
  oppFilled: Role[];
  /** Picked or banned this game, plus burned earlier in the series (hard Fearless). */
  unavailable: Set<string>;
}

/** Per-player rank of each champion among the ones still legal (1 = most played). */
function ranks(index: DraftIndex, player: string | undefined, role: Role, unavailable: Set<string>) {
  const out = new Map<string, number>();
  if (!player) return out;
  const m = index.player.get(`${player}|${role}`);
  if (!m) return out;
  const list = [...m.entries()].filter(([c, n]) => n > 0 && !unavailable.has(c)).sort((a, b) => b[1] - a[1]);
  list.forEach(([c], i) => out.set(c, i + 1));
  return out;
}

/** Feature matrix (row per candidate, DRAFT_FEATURES order) for one situation. */
export function situationFeatures(index: DraftIndex, s: DraftSituation, candidates: string[]): Float64Array {
  const k = DRAFT_FEATURES.length;
  const X = new Float64Array(candidates.length * k);
  const side = (players: Partial<Record<Role, string>>, filled: Role[]) => {
    const open = ROLES.filter((r) => !filled.includes(r));
    return open.map((r) => {
      const p = players[r];
      const key = `${p}|${r}`;
      return { r, ri: ROLES.indexOf(r), m: p ? index.player.get(key) : undefined, recent: p ? index.recent.get(key) : undefined, tot: p ? index.playerTotal.get(key) ?? 0 : 0, rank: ranks(index, p, r, s.unavailable) };
    });
  };
  const own = side(s.ownPlayers, s.ownFilled);
  const opp = side(s.oppPlayers, s.oppFilled);
  const teamGames = index.teamGames.get(s.team) ?? 0;
  const oppGames = index.teamGames.get(s.opponent) ?? 0;
  const recentOf = (o: typeof own, c: string) => o.reduce((m, x) => Math.max(m, Math.log1p(x.recent?.get(c) ?? 0)), 0);
  const block = (o: typeof own, c: string, roleCounts: number[] | undefined, roleTotal: number) => {
    if (!o.length) return [0, Math.log(0.1), -Math.log(NO_RANK), Math.log(0.02)];
    let comfort = 0;
    let share = -Infinity;
    let rank = -Infinity;
    let fit = 0;
    for (const x of o) {
      const n = x.m?.get(c) ?? 0;
      comfort = Math.max(comfort, Math.log1p(n));
      share = Math.max(share, Math.log((n + 0.1) / (x.tot + 1)));
      rank = Math.max(rank, -Math.log(x.rank.get(c) ?? NO_RANK));
      fit += roleCounts ? roleCounts[x.ri]! : 0;
    }
    return [comfort, share, rank, Math.log(0.02 + fit / (roleTotal + 1))];
  };
  candidates.forEach((c, i) => {
    const rc = index.champRole.get(c);
    const rt = rc ? rc.reduce((a, b) => a + b, 0) : 0;
    const row = [
      ...block(own, c, rc, rt),
      ...block(opp, c, rc, rt),
      Math.log(((index.presence.get(c) ?? 0) + 0.5) / (index.metaGames + 1)),
      Math.log(((index.teamPick.get(`${s.team}|${c}`) ?? 0) + 0.5) / (teamGames + 1)),
      Math.log(((index.teamBan.get(`${s.team}|${c}`) ?? 0) + 0.5) / (teamGames + 1)),
      recentOf(own, c),
      recentOf(opp, c),
      Math.log(((index.teamPick.get(`${s.opponent}|${c}`) ?? 0) + 0.5) / (oppGames + 1)),
      Math.log(((index.bannedAgainst.get(`${s.opponent}|${c}`) ?? 0) + 0.5) / (oppGames + 1)),
    ];
    for (let j = 0; j < k; j++) X[i * k + j] = row[j]!;
  });
  return X;
}

export interface ChoiceEvent {
  /** Row-major candidates × features. */
  X: ArrayLike<number>;
  chosen: number;
}

export interface DraftModel {
  features: DraftFeature[];
  weights: number[];
}

/** Softmax probability of each candidate under a model (model features are looked up in DRAFT_FEATURES columns). */
export function scoreSituation(model: DraftModel, X: ArrayLike<number>, n: number): Float64Array {
  const k = DRAFT_FEATURES.length;
  const cols = model.features.map((f) => DRAFT_FEATURES.indexOf(f));
  const z = new Float64Array(n);
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let j = 0; j < cols.length; j++) v += model.weights[j]! * X[i * k + cols[j]!]!;
    z[i] = v;
    if (v > max) max = v;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += z[i] = Math.exp(z[i]! - max);
  for (let i = 0; i < n; i++) z[i]! /= sum;
  return z;
}

/**
 * Conditional logit (softmax over each event's candidates), fitted by Newton's method with an L2 penalty.
 * The model has a handful of weights, so this converges in a few iterations.
 */
export function fitConditionalLogit(events: ChoiceEvent[], features: DraftFeature[], lambda = 1, iterations = 25): DraftModel {
  const K = DRAFT_FEATURES.length;
  const cols = features.map((f) => DRAFT_FEATURES.indexOf(f));
  const k = cols.length;
  const w = new Array<number>(k).fill(0);
  for (let it = 0; it < iterations; it++) {
    const g = new Array<number>(k).fill(0);
    const H = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (const e of events) {
      const n = e.X.length / K;
      const p = scoreSituation({ features, weights: w }, e.X, n);
      const mean = new Array<number>(k).fill(0);
      const second = Array.from({ length: k }, () => new Array<number>(k).fill(0));
      for (let i = 0; i < n; i++) {
        const pi = p[i]!;
        if (pi < 1e-12) continue;
        for (let a = 0; a < k; a++) {
          const xa = e.X[i * K + cols[a]!]!;
          mean[a]! += pi * xa;
          for (let b = a; b < k; b++) second[a]![b]! += pi * xa * e.X[i * K + cols[b]!]!;
        }
      }
      for (let a = 0; a < k; a++) {
        g[a]! += e.X[e.chosen * K + cols[a]!]! - mean[a]!;
        for (let b = a; b < k; b++) H[a]![b]! += second[a]![b]! - mean[a]! * mean[b]!;
      }
    }
    for (let a = 0; a < k; a++) {
      g[a]! -= lambda * w[a]!;
      H[a]![a]! += lambda;
      for (let b = 0; b < a; b++) H[a]![b] = H[b]![a]!;
    }
    const step = solve(H, g);
    // Backtracking line search on the penalised log-likelihood keeps Newton from overshooting.
    const base = objective(events, features, w, lambda);
    let t = 1;
    let next = w.map((x, a) => x + step[a]!);
    while (t > 1e-4 && !(objective(events, features, next, lambda) >= base - 1e-9)) {
      t /= 2;
      next = w.map((x, a) => x + t * step[a]!);
    }
    let delta = 0;
    for (let a = 0; a < k; a++) {
      delta = Math.max(delta, Math.abs(next[a]! - w[a]!));
      w[a] = next[a]!;
    }
    if (delta < 1e-6) break;
  }
  return { features, weights: w };
}

/** Penalised log-likelihood of the chosen candidates. */
function objective(events: ChoiceEvent[], features: DraftFeature[], w: number[], lambda: number) {
  const K = DRAFT_FEATURES.length;
  let ll = 0;
  for (const e of events) ll += Math.log(Math.max(scoreSituation({ features, weights: w }, e.X, e.X.length / K)[e.chosen]!, 1e-300));
  return ll - (lambda / 2) * w.reduce((a, x) => a + x * x, 0);
}

/** Gaussian elimination with partial pivoting for the small Newton system. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= M[r]![k]! * x[k]!;
    x[r] = s / M[r]![r]!;
  }
  return x;
}

/** Walk a pro game's recorded draft, yielding each step's situation and the actual choice. */
export function* draftSteps(g: ProGame, burned: Set<string>) {
  if (!g.order || g.order.length !== 20) return;
  const roleOf = new Map<string, Role>();
  for (const s of [g.blue, g.red]) for (const p of s.picks) roleOf.set(p.championId, p.role);
  const players = (s: ProSide) => Object.fromEntries(s.picks.map((p) => [p.role, p.player])) as Partial<Record<Role, string>>;
  const filled: Record<"b" | "r", Role[]> = { b: [], r: [] };
  const gone = new Set(burned);
  for (let i = 0; i < 20; i++) {
    const a = g.order[i]!;
    const ownSide = a.side === "b" ? g.blue : g.red;
    const oppSide = a.side === "b" ? g.red : g.blue;
    const o = a.side === "b" ? "r" : "b";
    const situation: DraftSituation = {
      team: ownSide.team,
      opponent: oppSide.team,
      ownPlayers: players(ownSide),
      oppPlayers: players(oppSide),
      ownFilled: [...filled[a.side]],
      oppFilled: [...filled[o]],
      unavailable: new Set(gone),
    };
    yield { step: i, type: a.type === "p" ? ("pick" as const) : ("ban" as const), situation, actual: a.championId };
    gone.add(a.championId);
    if (a.type === "p") {
      const r = roleOf.get(a.championId);
      if (r) filled[a.side].push(r);
    }
  }
}

export interface RankMetrics {
  n: number;
  hit1: number;
  hit3: number;
  hit5: number;
  hit10: number;
  logLoss: number;
}
export class RankTally {
  n = 0;
  h1 = 0;
  h3 = 0;
  h5 = 0;
  h10 = 0;
  ll = 0;
  /** rank is 1-based; p is the probability given to the actual choice. */
  add(rank: number, p: number) {
    this.n++;
    if (rank <= 1) this.h1++;
    if (rank <= 3) this.h3++;
    if (rank <= 5) this.h5++;
    if (rank <= 10) this.h10++;
    this.ll -= Math.log(Math.max(p, 1e-9));
  }
  /** Expected hits for a uniform guess over n candidates. */
  addUniform(n: number) {
    this.n++;
    this.h1 += 1 / n;
    this.h3 += Math.min(3, n) / n;
    this.h5 += Math.min(5, n) / n;
    this.h10 += Math.min(10, n) / n;
    this.ll += Math.log(n);
  }
  result(): RankMetrics {
    const d = this.n || 1;
    return { n: this.n, hit1: this.h1 / d, hit3: this.h3 / d, hit5: this.h5 / d, hit10: this.h10 / d, logLoss: this.ll / d };
  }
}

/** 1-based rank of index `actual` in scores (ties broken against the actual: a pessimistic rank). */
export function rankOf(scores: ArrayLike<number>, actual: number) {
  const v = scores[actual]!;
  let r = 1;
  for (let i = 0; i < scores.length; i++) if (i !== actual && scores[i]! >= v) r++;
  return r;
}
