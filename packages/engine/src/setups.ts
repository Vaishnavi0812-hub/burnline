/**
 * Objective-setup analytics: how teams position their five players around a
 * neutral objective's spawn, what that is worth, and how each team deviates from
 * the league.
 *
 * Inputs are objective instances reconstructed from official GRID event feeds
 * (all ten player positions on every event). Pure and deterministic.
 */
import { contributions, evaluate, fitLogistic, predict, wilson, type LogisticModel, type Metrics } from "./logistic.js";

export type ObjectiveKind = "dragon" | "elder" | "grubs" | "herald" | "baron" | "atakhan";
export const OBJECTIVE_KINDS: ObjectiveKind[] = ["grubs", "dragon", "herald", "atakhan", "baron", "elder"];
export type MapSide = "blue" | "red";
export const ROLE_NAMES = ["Top", "Jungle", "Mid", "Bot", "Support"] as const;

export interface Frame {
  t: number;
  /** [x, y] for ten players: blue top..support, then red top..support */
  pos: number[][];
  alive: number[];
  nw: [number, number];
}

export interface ObjectiveInstance {
  kind: ObjectiveKind;
  npc: string;
  pit: [number, number];
  spawnAt: number;
  takenAt: number | null;
  taker: MapSide | null;
  split?: [number, number];
  dragonsBefore: [number, number];
  frames: Frame[];
}

/** Within this distance of the pit a player counts as committed to the objective. */
export const COMMIT_RADIUS = 3000;
/** Within this distance a player is in the objective's quadrant (can arrive in a few seconds). */
export const REGION_RADIUS = 5500;
/** Distance assigned to a dead player. */
const DEAD_DISTANCE = 12000;
/** Seconds before the spawn at which the "before setup" state is read. */
export const PRE_OFFSET = 60;
/** Seconds before the take at which the setup that played the objective is read. */
export const PLAY_OFFSET = 20;

export function frameAt(frames: Frame[], t: number): Frame | null {
  let best: Frame | null = null;
  for (const f of frames) {
    if (f.t <= t) {
      if (!best || f.t >= best.t) best = f;
    }
  }
  return best;
}

const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

export interface SidePresence {
  /** alive players within COMMIT_RADIUS */
  committed: number;
  /** alive players within REGION_RADIUS */
  region: number;
  alive: number;
  /** mean distance to the pit, dead players counted as far away */
  meanDistance: number;
  /** role indices (0-4) of alive players outside the region */
  absent: number[];
  /** role indices of committed players */
  present: number[];
}

export function presence(frame: Frame, side: MapSide, pit: [number, number]): SidePresence {
  const off = side === "blue" ? 0 : 5;
  let committed = 0;
  let region = 0;
  let alive = 0;
  let total = 0;
  const absent: number[] = [];
  const present: number[] = [];
  for (let r = 0; r < 5; r++) {
    const i = off + r;
    if (!frame.alive[i]) {
      total += DEAD_DISTANCE;
      continue;
    }
    alive++;
    const d = dist(frame.pos[i]!, pit);
    total += d;
    if (d <= COMMIT_RADIUS) {
      committed++;
      present.push(r);
    }
    if (d <= REGION_RADIUS) region++;
    else absent.push(r);
  }
  return { committed, region, alive, meanDistance: total / 5, absent, present };
}

// ---------------------------------------------------------------------------
// Expected objective control (xObj)
// ---------------------------------------------------------------------------

/** Features read before the setup (state only) and at the spawn (state plus setup). */
export const PRE_FEATURES = ["goldShare", "goldDiffK", "aliveDiff", "soulPoint", "dragonDiff", ...OBJECTIVE_KINDS.map((k) => `side:${k}`)];
export const SETUP_FEATURES = [...PRE_FEATURES, "committedDiff", "regionDiff", "distanceAdvK"];

/**
 * Feature vector for one objective instance from one team's perspective at time t.
 * Every feature flips sign when the perspective flips, so the fitted model is
 * symmetric: P(blue takes) = 1 - P(red takes), up to the fitted intercept.
 */
export function featureVector(inst: ObjectiveInstance, perspective: MapSide, t: number, withSetup: boolean): number[] | null {
  const f = frameAt(inst.frames, t);
  if (!f) return null;
  const s = perspective === "blue" ? 1 : -1;
  const [nwB, nwR] = f.nw;
  const goldShare = nwB + nwR > 0 ? ((nwB - nwR) / (nwB + nwR)) * 10 : 0;
  const goldDiffK = (nwB - nwR) / 1000;
  const aliveB = f.alive.slice(0, 5).reduce((a, b) => a + b, 0);
  const aliveR = f.alive.slice(5).reduce((a, b) => a + b, 0);
  const [dB, dR] = inst.dragonsBefore;
  const soul = inst.kind === "dragon" ? (dB === 3 ? 1 : 0) - (dR === 3 ? 1 : 0) : 0;
  const x = [
    s * goldShare,
    s * goldDiffK,
    s * (aliveB - aliveR),
    s * soul,
    inst.kind === "dragon" || inst.kind === "elder" ? s * (dB - dR) : 0,
    ...OBJECTIVE_KINDS.map((k) => (k === inst.kind ? s : 0)),
  ];
  if (!withSetup) return x;
  const pb = presence(f, "blue", inst.pit);
  const pr = presence(f, "red", inst.pit);
  return [...x, s * (pb.committed - pr.committed), s * (pb.region - pr.region), (s * (pr.meanDistance - pb.meanDistance)) / 1000];
}

export interface XObjModels {
  pre: LogisticModel;
  setup: LogisticModel;
  evaluation: {
    trainUntil: string;
    train: number;
    test: number;
    baseline: Metrics; // gold and numbers only, read 60 s before the spawn
    pre: Metrics;
    setup: Metrics;
  };
}

export interface LabelledInstance {
  inst: ObjectiveInstance;
  date: string; // ISO date of the game, for the time split
}

function rows(data: LabelledInstance[], withSetup: boolean, pre: boolean) {
  const X: number[][] = [];
  const y: number[] = [];
  for (const { inst } of data) {
    if (!inst.taker) continue;
    const t = pre ? inst.spawnAt - PRE_OFFSET : inst.spawnAt;
    for (const side of ["blue", "red"] as MapSide[]) {
      const x = featureVector(inst, side, t, withSetup);
      if (!x) continue;
      X.push(x);
      y.push(inst.taker === side ? 1 : 0);
    }
  }
  return { X, y };
}

/**
 * Fit the before-setup and at-spawn models on games before `trainUntil` and
 * evaluate both on the later games. The baseline uses gold only.
 */
export function fitXObj(data: LabelledInstance[], trainUntil: string, lambda = 2): XObjModels {
  const train = data.filter((d) => d.date < trainUntil);
  const test = data.filter((d) => d.date >= trainUntil);
  const baseFeatures = ["goldShare", "goldDiffK"];
  const pick = (X: number[][], names: string[]) => X.map((r) => names.map((n) => r[PRE_FEATURES.indexOf(n)]!));

  const trPre = rows(train, false, true);
  const tePre = rows(test, false, true);
  const trSet = rows(train, true, false);
  const teSet = rows(test, true, false);

  const baseline = fitLogistic(pick(trPre.X, baseFeatures), trPre.y, baseFeatures, { lambda });
  const pre = fitLogistic(trPre.X, trPre.y, PRE_FEATURES, { lambda });
  const setup = fitLogistic(trSet.X, trSet.y, SETUP_FEATURES, { lambda });

  const evalOn = (m: LogisticModel, X: number[][], y: number[]) => evaluate(X.map((x) => predict(m, x)), y);
  return {
    pre,
    setup,
    evaluation: {
      trainUntil,
      train: train.length,
      test: test.length,
      baseline: evalOn(baseline, pick(tePre.X, baseFeatures), tePre.y),
      pre: evalOn(pre, tePre.X, tePre.y),
      setup: evalOn(setup, teSet.X, teSet.y),
    },
  };
}

export interface InstanceValue {
  /** P(this side takes it), from the state 60 s before the spawn */
  xPre: number;
  /** P(this side takes it), from the state and positions at the spawn */
  xSetup: number;
  /** 1 if this side took it */
  actual: number;
  /** largest feature contributions to the at-spawn estimate, in logit units */
  drivers: { feature: string; logit: number }[];
}

export function valueInstance(models: Pick<XObjModels, "pre" | "setup">, inst: ObjectiveInstance, side: MapSide): InstanceValue | null {
  const xp = featureVector(inst, side, inst.spawnAt - PRE_OFFSET, false);
  const xs = featureVector(inst, side, inst.spawnAt, true);
  if (!xp || !xs) return null;
  const drivers = contributions(models.setup, xs)
    .filter((c) => Math.abs(c.logit) > 0.05)
    .sort((a, b) => Math.abs(b.logit) - Math.abs(a.logit))
    .slice(0, 4);
  return { xPre: predict(models.pre, xp), xSetup: predict(models.setup, xs), actual: inst.taker === side ? 1 : 0, drivers };
}

// ---------------------------------------------------------------------------
// Team setup profiles
// ---------------------------------------------------------------------------

export interface TeamInstance {
  inst: ObjectiveInstance;
  side: MapSide;
  seriesId: string;
  gameId: string;
  gameNumber: number;
  date: string;
  opponent: string;
}

/** Seconds relative to the spawn at which the side first had `k` players committed (null if never, from 90 s before). */
export function arrivalTime(inst: ObjectiveInstance, side: MapSide, k = 3): number | null {
  for (const f of inst.frames) {
    if (f.t < inst.spawnAt - 90 || f.t > inst.spawnAt + 60) continue;
    if (presence(f, side, inst.pit).committed >= k) return f.t - inst.spawnAt;
  }
  return null;
}

export type GoldState = "ahead" | "even" | "behind";
export function goldState(inst: ObjectiveInstance, side: MapSide): GoldState {
  const f = frameAt(inst.frames, inst.spawnAt);
  if (!f) return "even";
  const d = side === "blue" ? f.nw[0] - f.nw[1] : f.nw[1] - f.nw[0];
  return d > 1500 ? "ahead" : d < -1500 ? "behind" : "even";
}

export interface KindProfile {
  kind: ObjectiveKind;
  n: number;
  taken: number;
  takeRate: number;
  takeRateCI: [number, number];
  /** mean committed players at the spawn, team vs opponent */
  committed: number;
  opponentCommitted: number;
  /** distribution of committed players at the spawn, index = count 0-5 */
  commitHistogram: number[];
  /** conceded: at most one committed while the opponent had three or more */
  conceded: number;
  concedeRate: number;
  /** share of spawns with three or more players already committed at the spawn */
  readyRate: number;
  /** taken instances: players committed 20 s before the take, team vs opponent */
  playCommitted: number;
  playOpponentCommitted: number;
  /** share of taken instances each role (0-4) was outside the objective's quadrant 20 s before the take */
  absentRole: number[];
  /** number of taken instances behind playCommitted and absentRole */
  played: number;
  byGold: Record<GoldState, { n: number; taken: number; concedeRate: number }>;
  /** mean expected values and their decomposition, in percentage points of take probability */
  xPre: number;
  xSetup: number;
  setupAdded: number;
  execution: number;
  /** standard errors of the two means above */
  setupAddedSE: number;
  executionSE: number;
}

export interface TeamSetupProfile {
  team: string;
  games: number;
  kinds: KindProfile[];
}

/** [spawns, taken] for each (our committed 0..5) × (their committed 0..5) at the spawn. */
export type CommitGrid = Array<Array<[number, number]>>;
export type CommitTable = Record<ObjectiveKind, Record<GoldState | "all", CommitGrid>>;

/** League-wide take counts by both sides' commitment at the spawn, per objective and gold state (team perspective, both sides). */
export function commitTable(items: TeamInstance[]): CommitTable {
  const grid = (): CommitGrid => Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0] as [number, number]));
  const out = {} as CommitTable;
  for (const k of OBJECTIVE_KINDS) out[k] = { all: grid(), ahead: grid(), even: grid(), behind: grid() };
  for (const it of items) {
    if (it.inst.taker === null) continue;
    const f = frameAt(it.inst.frames, it.inst.spawnAt);
    if (!f) continue;
    const me = presence(f, it.side, it.inst.pit).committed;
    const opp = presence(f, it.side === "blue" ? "red" : "blue", it.inst.pit).committed;
    const won = it.inst.taker === it.side ? 1 : 0;
    for (const g of ["all", goldState(it.inst, it.side)] as const) {
      const cell = out[it.inst.kind][g][me]![opp]!;
      cell[0]++;
      cell[1] += won;
    }
  }
  return out;
}

export interface CounterOption {
  committed: number;
  /** Expected take rate against this opponent's usual commitment. */
  takeRate: number;
  /** League spawns behind the estimate (weighted by the opponent's commitment mix). */
  support: number;
}

/**
 * For each number of players we could commit (0..5), the league take rate in that situation,
 * averaged over how often this opponent commits each count. Cells are shrunk toward the row's
 * overall rate (k pseudo-spawns) so thin cells don't swing the answer.
 */
export function counterSetup(grid: CommitGrid, opponentHistogram: number[], k = 8): CounterOption[] {
  const total = opponentHistogram.reduce((a, b) => a + b, 0);
  const out: CounterOption[] = [];
  for (let c = 0; c <= 5; c++) {
    const row = grid[c]!;
    const rn = row.reduce((a, x) => a + x[0], 0);
    const rw = row.reduce((a, x) => a + x[1], 0);
    const rowRate = (rw + 1) / (rn + 2);
    let rate = 0;
    let support = 0;
    for (let o = 0; o <= 5; o++) {
      const w = total ? opponentHistogram[o]! / total : 0;
      const [n, t] = row[o]!;
      rate += w * ((t + k * rowRate) / (n + k));
      support += w * n;
    }
    out.push({ committed: c, takeRate: rate, support: Math.round(support) });
  }
  return out;
}

export function profileKind(items: TeamInstance[], kind: ObjectiveKind, models: Pick<XObjModels, "pre" | "setup"> | null): KindProfile {
  const list = items.filter((i) => i.inst.kind === kind && i.inst.taker !== null);
  const hist = [0, 0, 0, 0, 0, 0];
  let committed = 0;
  let oppCommitted = 0;
  let taken = 0;
  let conceded = 0;
  let ready = 0;
  let played = 0;
  let playMe = 0;
  let playOpp = 0;
  const absent = [0, 0, 0, 0, 0];
  const byGold: KindProfile["byGold"] = {
    ahead: { n: 0, taken: 0, concedeRate: 0 },
    even: { n: 0, taken: 0, concedeRate: 0 },
    behind: { n: 0, taken: 0, concedeRate: 0 },
  };
  const concededByGold = { ahead: 0, even: 0, behind: 0 };
  let xPre = 0;
  let xSetup = 0;
  let nVal = 0;
  let actualVal = 0;
  let addSq = 0;
  let exeSq = 0;
  for (const it of list) {
    const f = frameAt(it.inst.frames, it.inst.spawnAt);
    if (!f) continue;
    const me = presence(f, it.side, it.inst.pit);
    const opp = presence(f, it.side === "blue" ? "red" : "blue", it.inst.pit);
    hist[me.committed]!++;
    committed += me.committed;
    oppCommitted += opp.committed;
    const won = it.inst.taker === it.side;
    if (won) taken++;
    const isConceded = me.committed <= 1 && opp.committed >= 3;
    if (isConceded) conceded++;
    if (me.committed >= 3) ready++;
    if (it.inst.takenAt !== null) {
      const pf = frameAt(it.inst.frames, it.inst.takenAt - PLAY_OFFSET);
      if (pf) {
        const pm = presence(pf, it.side, it.inst.pit);
        const po = presence(pf, it.side === "blue" ? "red" : "blue", it.inst.pit);
        played++;
        playMe += pm.committed;
        playOpp += po.committed;
        for (const r of pm.absent) absent[r]!++;
      }
    }
    const gs = goldState(it.inst, it.side);
    byGold[gs].n++;
    if (won) byGold[gs].taken++;
    if (isConceded) concededByGold[gs]++;
    if (models) {
      const v = valueInstance(models, it.inst, it.side);
      if (v) {
        xPre += v.xPre;
        xSetup += v.xSetup;
        actualVal += v.actual;
        addSq += (v.xSetup - v.xPre) ** 2;
        exeSq += (v.actual - v.xSetup) ** 2;
        nVal++;
      }
    }
  }
  const n = list.length;
  for (const g of ["ahead", "even", "behind"] as GoldState[]) byGold[g].concedeRate = byGold[g].n ? concededByGold[g] / byGold[g].n : 0;
  return {
    kind,
    n,
    taken,
    takeRate: n ? taken / n : 0,
    takeRateCI: wilson(taken, n),
    committed: n ? committed / n : 0,
    opponentCommitted: n ? oppCommitted / n : 0,
    commitHistogram: hist,
    conceded,
    concedeRate: n ? conceded / n : 0,
    readyRate: n ? ready / n : 0,
    playCommitted: played ? playMe / played : 0,
    playOpponentCommitted: played ? playOpp / played : 0,
    absentRole: absent.map((c) => (played ? c / played : 0)),
    played,
    byGold,
    xPre: nVal ? xPre / nVal : 0,
    xSetup: nVal ? xSetup / nVal : 0,
    setupAdded: nVal ? (xSetup - xPre) / nVal : 0,
    execution: nVal ? (actualVal - xSetup) / nVal : 0,
    setupAddedSE: nVal > 1 ? Math.sqrt(Math.max(addSq / nVal - ((xSetup - xPre) / nVal) ** 2, 1e-9) / nVal) : 1,
    executionSE: nVal > 1 ? Math.sqrt(Math.max(exeSq / nVal - ((actualVal - xSetup) / nVal) ** 2, 1e-9) / nVal) : 1,
  };
}

export function teamProfile(team: string, items: TeamInstance[], models: Pick<XObjModels, "pre" | "setup"> | null): TeamSetupProfile {
  const games = new Set(items.map((i) => i.gameId)).size;
  const kinds = OBJECTIVE_KINDS.map((k) => profileKind(items, k, models)).filter((k) => k.n > 0);
  return { team, games, kinds };
}

// ---------------------------------------------------------------------------
// Scouting findings: where a team differs from the league, with evidence
// ---------------------------------------------------------------------------

export interface Finding {
  kind: ObjectiveKind;
  metric: "takeRate" | "readyRate" | "concedeRate" | "concedeWhenBehind" | "absentRole" | "setupAdded" | "execution";
  text: string;
  team: number;
  league: number;
  n: number;
  /** two-proportion z score, or a standardised mean difference for the xObj metrics */
  z: number;
  role?: number;
}

const KIND_LABEL: Record<ObjectiveKind, string> = {
  grubs: "Void Grubs",
  dragon: "dragons",
  herald: "Rift Herald",
  atakhan: "Atakhan",
  baron: "Baron",
  elder: "Elder Dragon",
};

function zProp(x: number, n: number, p0: number): number {
  if (n === 0 || p0 <= 0 || p0 >= 1) return 0;
  return (x / n - p0) / Math.sqrt((p0 * (1 - p0)) / n);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * Compare a team's profile with the league's and keep only differences that are
 * both large enough to matter and unlikely to be noise (|z| >= 2, n >= 8).
 */
export function findings(team: TeamSetupProfile, league: TeamSetupProfile, minN = 8): Finding[] {
  const out: Finding[] = [];
  for (const k of team.kinds) {
    const L = league.kinds.find((x) => x.kind === k.kind);
    if (!L || k.n < minN) continue;
    const label = KIND_LABEL[k.kind];
    const zt = zProp(k.taken, k.n, L.takeRate);
    if (Math.abs(zt) >= 2)
      out.push({ kind: k.kind, metric: "takeRate", team: k.takeRate, league: L.takeRate, n: k.n, z: zt, text: `Take ${pct(k.takeRate)} of ${label} (league ${pct(L.takeRate)}, ${k.n} spawns).` });
    const zc = zProp(k.conceded, k.n, L.concedeRate);
    if (Math.abs(zc) >= 2 && Math.abs(k.concedeRate - L.concedeRate) >= 0.08)
      out.push({
        kind: k.kind,
        metric: "concedeRate",
        team: k.concedeRate,
        league: L.concedeRate,
        n: k.n,
        z: zc,
        text: `Concede ${label} without a contest ${pct(k.concedeRate)} of the time (league ${pct(L.concedeRate)}): one or no player near the pit at the spawn while the opponent has three or more.`,
      });
    const b = k.byGold.behind;
    if (b.n >= minN) {
      const lb = L.byGold.behind;
      const zb = zProp(Math.round(b.concedeRate * b.n), b.n, lb.concedeRate);
      if (Math.abs(zb) >= 2 && Math.abs(b.concedeRate - lb.concedeRate) >= 0.1)
        out.push({
          kind: k.kind,
          metric: "concedeWhenBehind",
          team: b.concedeRate,
          league: lb.concedeRate,
          n: b.n,
          z: zb,
          text: `When behind by more than 1.5k gold, they concede ${label} ${pct(b.concedeRate)} of the time (league ${pct(lb.concedeRate)}, ${b.n} spawns).`,
        });
    }
    for (let r = 0; r < 5; r++) {
      const p0 = L.absentRole[r]!;
      const tr = k.absentRole[r]!;
      const z = zProp(Math.round(tr * k.played), k.played, p0);
      if (Math.abs(z) >= 2.5 && Math.abs(tr - p0) >= 0.12)
        out.push({
          kind: k.kind,
          metric: "absentRole",
          role: r,
          team: tr,
          league: p0,
          n: k.played,
          z,
          text: `${ROLE_NAMES[r]} is away from the fight area in the 20 s before ${label} is taken ${pct(tr)} of the time (league ${pct(p0)}).`,
        });
    }
    const zr = zProp(Math.round(k.readyRate * k.n), k.n, L.readyRate);
    if (Math.abs(zr) >= 2 && Math.abs(k.readyRate - L.readyRate) >= 0.08)
      out.push({
        kind: k.kind,
        metric: "readyRate",
        team: k.readyRate,
        league: L.readyRate,
        n: k.n,
        z: zr,
        text: `Have three or more players at ${label} when it spawns ${pct(k.readyRate)} of the time (league ${pct(L.readyRate)}).`,
      });
    if (k.n < 20) continue; // the xObj decomposition needs more spawns to be stable
    const zs = k.setupAdded / k.setupAddedSE;
    if (Math.abs(k.setupAdded) >= 0.04 && Math.abs(zs) >= 2)
      out.push({
        kind: k.kind,
        metric: "setupAdded",
        team: k.setupAdded,
        league: 0,
        n: k.n,
        z: zs,
        text: `Their positioning in the last minute ${k.setupAdded > 0 ? "adds" : "costs"} ${Math.abs(Math.round(k.setupAdded * 100))} points of ${label} control probability on average.`,
      });
    const ze = k.execution / k.executionSE;
    if (Math.abs(k.execution) >= 0.06 && Math.abs(ze) >= 2)
      out.push({
        kind: k.kind,
        metric: "execution",
        team: k.execution,
        league: 0,
        n: k.n,
        z: ze,
        text: `They take ${label} ${Math.abs(Math.round(k.execution * 100))} points ${k.execution > 0 ? "more" : "less"} often than their setups predict: ${k.execution > 0 ? "they win contests they should not" : "good setups are not converted"}.`,
      });
  }
  return out.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
}
