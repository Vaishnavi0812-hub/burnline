/**
 * GRID lists a team's players in no guaranteed role order. Assign roles per game
 * by scoring all 120 orderings against two priors built from the public
 * Leaguepedia dataset (data/pro): which role each player plays, and which role
 * each champion is played in.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GameRecord } from "./feed.js";
import { root } from "./paths.js";

const ROLES = ["TOP", "JUNGLE", "MID", "BOT", "SUPPORT"] as const;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const PERMS: number[][] = [];
(function permute(a: number[], k: number) {
  if (k === a.length) return void PERMS.push([...a]);
  for (let i = k; i < a.length; i++) {
    [a[k], a[i]] = [a[i]!, a[k]!];
    permute(a, k + 1);
    [a[k], a[i]] = [a[i]!, a[k]!];
  }
})([0, 1, 2, 3, 4], 0);

export class RoleResolver {
  private player = new Map<string, number[]>();
  private champ = new Map<string, number[]>();

  constructor() {
    const file = join(root, "data", "pro", "games.json");
    const cat = join(root, "data", "cache", "champions.json");
    if (!existsSync(file)) throw new Error("data/pro/games.json is missing (run npm run pro:compile)");
    const idToName = new Map<string, string>();
    if (existsSync(cat)) for (const c of JSON.parse(readFileSync(cat, "utf8")).champions) idToName.set(c.id, c.name);
    const games = JSON.parse(readFileSync(file, "utf8")) as Array<{ blue: { picks: Pick[] }; red: { picks: Pick[] } }>;
    for (const g of games)
      for (const p of [...g.blue.picks, ...g.red.picks]) {
        const r = ROLES.indexOf(p.role as (typeof ROLES)[number]);
        if (r < 0) continue;
        bump(this.player, norm(p.player), r);
        bump(this.champ, norm(idToName.get(p.championId) ?? p.championId), r);
      }
  }

  /** P(role | key) with add-one smoothing; uniform when unknown. */
  private prob(m: Map<string, number[]>, key: string, r: number) {
    const c = m.get(norm(key));
    if (!c) return 0.2;
    const tot = c.reduce((a, b) => a + b, 0);
    return (c[r]! + 0.5) / (tot + 2.5);
  }

  /** order[r] = index into players of the one playing role r. Also reports confidence. */
  assign(players: { name: string; champion: string }[]): { order: number[]; known: number } {
    let best = PERMS[0]!;
    let bestScore = -Infinity;
    for (const perm of PERMS) {
      // perm[i] = role of player i
      let s = 0;
      for (let i = 0; i < 5; i++) {
        const p = players[i]!;
        s += 2 * Math.log(this.prob(this.player, p.name, perm[i]!)) + Math.log(this.prob(this.champ, p.champion, perm[i]!));
      }
      if (s > bestScore) {
        bestScore = s;
        best = perm;
      }
    }
    const order = new Array(5).fill(0);
    best.forEach((role, i) => (order[role] = i));
    const known = players.filter((p) => this.player.has(norm(p.name))).length;
    return { order, known };
  }

  /** Reorder a game's rosters, frames and kills so that index = role (blue 0-4, red 5-9). */
  apply(g: GameRecord): { reordered: boolean } {
    const b = this.assign(g.blue.players);
    const r = this.assign(g.red.players);
    const map = [...b.order, ...r.order.map((i) => i + 5)]; // new index -> old index
    if (map.every((v, i) => v === i)) return { reordered: false };
    const inv = new Array(10).fill(0);
    map.forEach((old, nw) => (inv[old] = nw));
    g.blue.players = b.order.map((i) => g.blue.players[i]!);
    g.red.players = r.order.map((i) => g.red.players[i]!);
    for (const o of g.objectives)
      for (const f of o.frames) {
        f.pos = map.map((old) => f.pos[old]!);
        f.alive = map.map((old) => f.alive[old]!);
      }
    for (const k of g.kills) {
      if (k.killer >= 0) k.killer = inv[k.killer];
      if (k.victim >= 0) k.victim = inv[k.victim];
    }
    return { reordered: true };
  }
}

interface Pick {
  championId: string;
  role: string;
  player: string;
}

function bump(m: Map<string, number[]>, k: string, r: number) {
  let c = m.get(k);
  if (!c) m.set(k, (c = [0, 0, 0, 0, 0]));
  c[r]!++;
}
