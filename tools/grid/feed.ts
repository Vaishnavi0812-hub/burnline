/**
 * Streams one GRID League of Legends series feed (.jsonl.zst) and reduces it to
 * what Burnline needs: per game, the draft, rosters, result, kills, and every
 * neutral-objective instance with the ten player positions around its spawn and
 * its take.
 *
 * The GRID hackathon data is licensed for the hackathon only and must never be
 * committed. This module reads it in place; callers write results to data/grid/,
 * which is git-ignored.
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createZstdDecompress } from "node:zlib";

export type ObjectiveKind = "dragon" | "elder" | "grubs" | "herald" | "baron" | "atakhan";

export interface Frame {
  /** game clock, seconds */
  t: number;
  /** [x, y] for the ten players: blue top..support, then red top..support */
  pos: number[][];
  /** 1 alive, 0 dead, same order */
  alive: number[];
  /** team net worth, blue then red */
  nw: [number, number];
}

export interface ObjectiveInstance {
  kind: ObjectiveKind;
  npc: string; // e.g. oceanDrake, voidGrub, baron, voraciousAtakhan
  pit: [number, number];
  spawnAt: number;
  /** first kill of this instance, or null if never taken before the game ended */
  takenAt: number | null;
  /** "blue" | "red" | null; for grubs, the side that took most of the wave */
  taker: "blue" | "red" | null;
  /** grubs only: kills by side */
  split?: [number, number];
  /** dragons taken by each side before this spawn (soul context) */
  dragonsBefore: [number, number];
  /** frames from 90 s before spawn to 10 s after the take (or 150 s after spawn if longer) */
  frames: Frame[];
}

export interface KillEvent {
  t: number;
  killer: number; // player index 0-9, -1 if not a player
  victim: number;
  x: number;
  y: number;
}

export interface GameRecord {
  gameId: string;
  number: number;
  patch: string;
  duration: number;
  blue: { teamId: string; name: string; players: { id: string; name: string; champion: string }[] };
  red: { teamId: string; name: string; players: { id: string; name: string; champion: string }[] };
  winner: "blue" | "red" | null;
  draft: { type: "ban" | "pick"; side: "blue" | "red"; champion: string }[];
  objectives: ObjectiveInstance[];
  kills: KillEvent[];
}

export interface SeriesRecord {
  seriesId: string;
  valid: boolean;
  format: string | null;
  games: GameRecord[];
}

const FALLBACK_PITS: Record<string, [number, number]> = {
  dragon: [9866, 4414],
  baron: [5007, 10471],
};

function kindOf(npc: string): ObjectiveKind | null {
  if (npc === "elderDragon") return "elder";
  if (npc.endsWith("Drake")) return "dragon";
  if (npc.startsWith("voidGrub")) return "grubs";
  if (npc === "riftHerald") return "herald";
  if (npc === "baron") return "baron";
  if (npc.endsWith("Atakhan")) return "atakhan";
  return null;
}

interface GameState {
  id: string;
  number: number;
  clock: number;
  order: string[]; // player ids in frame order
  idx: Map<string, number>;
  teamSide: Map<string, "blue" | "red">;
  pos: number[][];
  alive: number[];
  nw: [number, number];
  frames: Frame[];
  open: Map<string, ObjectiveInstance>; // keyed by npc (grubs keyed "voidGrub")
  objectives: ObjectiveInstance[];
  dragons: [number, number];
  kills: KillEvent[];
  npcPos: Map<string, [number, number]>;
  last: any; // last full game state
}

/** Round to whole map units to keep caches small. */
const r = (v: number) => Math.round(v);

export async function readSeries(path: string, seriesId: string): Promise<SeriesRecord> {
  const games = new Map<string, GameState>();
  const rolledBack = new Set<string>();
  let lastSeries: any = null;
  let session = 0;

  const input = createReadStream(path).pipe(createZstdDecompress());
  const lines = createInterface({ input, crlfDelay: Infinity });

  for await (const line of lines) {
    if (!line) continue;
    const env = JSON.parse(line);
    for (const e of env.events as any[]) {
      if (e.type === "grid-started-feed") {
        session++;
        // A second session (three files) is a short invalid fragment; keep the first.
        if (session > 1) return finish(seriesId, games, rolledBack, lastSeries);
      }
      if (e.type === "series-!started-game" && e.target?.id) rolledBack.add(e.target.id);

      const ss = e.seriesState;
      if (ss && e.includesFullState) lastSeries = ss;
      for (const g of (ss?.games ?? []) as any[]) {
        let st = games.get(g.id);
        if (!st) {
          if (!g.teams || !g.teams.every((t: any) => t.side && t.players?.length === 5)) continue;
          st = initGame(g, games.size + 1);
          games.set(g.id, st);
        }
        if (e.includesFullState) {
          st.last = g;
          for (const n of g.nonPlayerCharacters ?? []) if (n.position) st.npcPos.set(n.id, [n.position.x, n.position.y]);
        }
        update(st, g);
        handleEvent(st, e);
        pushFrame(st);
      }
    }
  }
  return finish(seriesId, games, rolledBack, lastSeries);
}

function initGame(g: any, number: number): GameState {
  const teams = [...g.teams].sort((a: any, b: any) => (a.side === "blue" ? -1 : 1) - (b.side === "blue" ? -1 : 1));
  const order: string[] = [];
  const teamSide = new Map<string, "blue" | "red">();
  for (const t of teams) {
    teamSide.set(t.id, t.side);
    for (const p of t.players) order.push(p.id);
  }
  return {
    id: g.id,
    number,
    clock: g.clock?.currentSeconds ?? 0,
    order,
    idx: new Map(order.map((id, i) => [id, i])),
    teamSide,
    pos: order.map(() => [0, 0]),
    alive: order.map(() => 1),
    nw: [0, 0],
    frames: [],
    open: new Map(),
    objectives: [],
    dragons: [0, 0],
    kills: [],
    npcPos: new Map(),
    last: g,
  };
}

function update(st: GameState, g: any) {
  if (typeof g.clock?.currentSeconds === "number") st.clock = g.clock.currentSeconds;
  for (const t of g.teams ?? []) {
    const side = st.teamSide.get(t.id);
    if (side && typeof t.netWorth === "number") st.nw[side === "blue" ? 0 : 1] = t.netWorth;
    for (const p of t.players ?? []) {
      const i = st.idx.get(p.id);
      if (i === undefined) continue;
      if (p.position) st.pos[i] = [r(p.position.x), r(p.position.y)];
      if (typeof p.alive === "boolean") st.alive[i] = p.alive ? 1 : 0;
    }
  }
}

function sideOfActor(st: GameState, e: any): "blue" | "red" | null {
  const a = e.actor;
  if (!a) return null;
  if (a.state?.side === "blue" || a.state?.side === "red") return a.state.side;
  if (a.state?.teamId) return st.teamSide.get(a.state.teamId) ?? null;
  const i = st.idx.get(a.id);
  if (i !== undefined) return i < 5 ? "blue" : "red";
  return null;
}

function handleEvent(st: GameState, e: any) {
  const type: string = e.type;
  if (type === "player-killed-player") {
    const k = st.idx.get(e.actor?.id) ?? -1;
    const v = st.idx.get(e.target?.id) ?? -1;
    if (v >= 0) {
      st.alive[v] = 0;
      const [x, y] = st.pos[v];
      st.kills.push({ t: st.clock, killer: k, victim: v, x, y });
    }
    return;
  }
  if (type === "game-respawned-player") {
    const v = st.idx.get(e.target?.id);
    if (v !== undefined) st.alive[v] = 1;
    return;
  }
  if (type === "game-respawned-ATierNPC" || type === "game-respawned-STierNPC") {
    const npc: string = e.target?.id ?? "";
    const kind = kindOf(npc);
    if (!kind) return;
    const key = kind === "grubs" ? "voidGrub" : npc;
    if (kind === "grubs" && st.open.get(key)?.spawnAt === st.clock) return; // same wave
    // A previous instance of the same npc still open means it despawned untaken.
    const prev = st.open.get(key);
    if (prev) closeInstance(st, key);
    const pit = st.npcPos.get(npc) ?? (kind === "baron" || kind === "herald" || kind === "grubs" ? FALLBACK_PITS.baron : kind === "dragon" || kind === "elder" ? FALLBACK_PITS.dragon : null);
    // Atakhan's pit (top or bottom river) appears in later full states; filled in at finish.
    if (!pit && kind !== "atakhan") return;
    const inst: ObjectiveInstance = {
      kind,
      npc: key,
      pit: pit ? [r(pit[0]), r(pit[1])] : [0, 0],
      spawnAt: st.clock,
      takenAt: null,
      taker: null,
      dragonsBefore: [st.dragons[0], st.dragons[1]],
      frames: [],
    };
    if (kind === "grubs") inst.split = [0, 0];
    st.open.set(key, inst);
    return;
  }
  if (type === "player-killed-ATierNPC" || type === "player-killed-STierNPC") {
    const npc: string = e.target?.id ?? "";
    const kind = kindOf(npc);
    if (!kind) return;
    const key = kind === "grubs" ? "voidGrub" : npc;
    const inst = st.open.get(key);
    const side = sideOfActor(st, e);
    if (!inst || !side) return;
    if (kind === "grubs") {
      inst.split![side === "blue" ? 0 : 1]++;
      if (inst.takenAt === null) inst.takenAt = st.clock;
      if (inst.split![0] + inst.split![1] >= 3) closeInstance(st, key);
      return;
    }
    inst.takenAt = st.clock;
    inst.taker = side;
    if (kind === "dragon") st.dragons[side === "blue" ? 0 : 1]++;
    closeInstance(st, key);
  }
}

function closeInstance(st: GameState, key: string) {
  const inst = st.open.get(key);
  if (!inst) return;
  st.open.delete(key);
  if (inst.kind === "grubs" && inst.split) {
    const [b, rr] = inst.split;
    inst.taker = b + rr === 0 ? null : b >= rr ? "blue" : "red";
  }
  st.objectives.push(inst);
}

function pushFrame(st: GameState) {
  const f = st.frames[st.frames.length - 1];
  const frame: Frame = { t: st.clock, pos: st.pos.map((p) => [p[0], p[1]]), alive: [...st.alive], nw: [st.nw[0], st.nw[1]] };
  // Collapse several events at the same clock second into the latest state.
  if (f && f.t === frame.t) st.frames[st.frames.length - 1] = frame;
  else st.frames.push(frame);
}

/** The latest frame at or before time t (state is event-driven, so it holds until the next event). */
export function frameAt(frames: Frame[], t: number): Frame | null {
  let lo = 0;
  let hi = frames.length - 1;
  let best: Frame | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) {
      best = frames[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

function windowFrames(frames: Frame[], from: number, to: number): Frame[] {
  const out: Frame[] = [];
  for (let t = from; t <= to; t += 2) {
    const f = frameAt(frames, t);
    if (f) out.push({ ...f, t });
  }
  return out;
}

function finish(seriesId: string, games: Map<string, GameState>, rolledBack: Set<string>, lastSeries: any): SeriesRecord {
  const out: GameRecord[] = [];
  let n = 0;
  for (const st of games.values()) {
    if (rolledBack.has(st.id)) continue;
    for (const key of [...st.open.keys()]) closeInstance(st, key);
    const g = st.last;
    const final = (lastSeries?.games ?? []).find((x: any) => x.id === st.id) ?? g;
    if (!final?.finished) continue;
    n++;
    const teams = [...final.teams];
    const blue = teams.find((t: any) => t.side === "blue");
    const red = teams.find((t: any) => t.side === "red");
    if (!blue || !red) continue;
    const roster = (t: any) => ({
      teamId: t.id,
      name: t.name,
      players: (t.players ?? []).map((p: any) => ({ id: p.id, name: p.name, champion: p.character?.name ?? "" })),
    });
    const sideOfTeam = (id: string) => (id === blue.id ? "blue" : "red") as "blue" | "red";
    for (const o of st.objectives) {
      if (o.pit[0] === 0 && o.pit[1] === 0) {
        const p = st.npcPos.get(o.npc);
        if (p) o.pit = [r(p[0]), r(p[1])];
      }
    }
    st.objectives = st.objectives.filter((o) => o.pit[0] !== 0 || o.pit[1] !== 0);
    st.objectives.sort((a, b) => a.spawnAt - b.spawnAt);
    for (const o of st.objectives) {
      const end = o.takenAt === null ? o.spawnAt + 150 : Math.min(o.takenAt + 10, o.spawnAt + 150);
      o.frames = windowFrames(st.frames, o.spawnAt - 90, end);
      if (o.takenAt !== null && o.takenAt > o.spawnAt + 140) {
        // A late take: also keep the 60 s that led up to it.
        o.frames.push(...windowFrames(st.frames, o.takenAt - 60, o.takenAt + 10));
      }
    }
    out.push({
      gameId: st.id,
      number: n,
      patch: final.titleVersion?.name ?? "",
      duration: st.frames.length ? st.frames[st.frames.length - 1].t : 0,
      blue: roster(blue),
      red: roster(red),
      winner: blue.won ? "blue" : red.won ? "red" : null,
      draft: (final.draftActions ?? []).map((a: any) => ({
        type: a.type === "ban" ? "ban" : "pick",
        side: sideOfTeam(a.drafter?.id),
        champion: a.draftable?.name ?? "",
      })),
      objectives: st.objectives,
      kills: st.kills,
    });
  }
  return { seriesId, valid: lastSeries?.valid !== false, format: lastSeries?.format ?? null, games: out };
}
