/**
 * Serves objective-setup scouting built from the official hackathon GRID data.
 *
 * Reads data/grid/setups.json (from tools/grid/build-setups.ts) and the per-series
 * extracts in data/grid/series/. Both are derived from licensed data, live only on
 * the local machine and are never committed or published. When they are missing,
 * every endpoint says so and how to build them.
 */
import fs from "node:fs";
import path from "node:path";
import {
  counterSetup,
  frameAt,
  PLAY_OFFSET,
  presence,
  valueInstance,
  type CommitTable,
  type GoldState,
  type LogisticModel,
  type TeamSetupProfile,
  type MapSide,
  type ObjectiveInstance,
  type ObjectiveKind,
} from "@burnline/engine";

export interface InstanceSummary {
  seriesId: string;
  gameId: string;
  gameNumber: number;
  date: string;
  side: MapSide;
  opponent: string;
  kind: ObjectiveKind;
  npc: string;
  spawnAt: number;
  takenAt: number | null;
  taker: MapSide | null;
}

interface SetupsFile {
  generatedAt: string;
  source: string;
  games: number;
  spawns: number;
  evaluation: unknown;
  models: { pre: LogisticModel; setup: LogisticModel };
  commits?: CommitTable;
  league: unknown;
  teams: Array<{ id: string; name: string; games: number; events: string[]; profile: unknown; findings: unknown[]; instances: InstanceSummary[] }>;
}

interface StoredGame {
  gameId: string;
  number: number;
  patch: string;
  blue: { teamId: string; name: string; players: { id: string; name: string; champion: string }[] };
  red: { teamId: string; name: string; players: { id: string; name: string; champion: string }[] };
  winner: MapSide | null;
  objectives: ObjectiveInstance[];
  kills: { t: number; killer: number; victim: number; x: number; y: number }[];
}

interface StoredSeries {
  seriesId: string;
  event: string;
  stage: string;
  scheduled: string;
  games: StoredGame[];
}

export class SetupData {
  private data: SetupsFile | null = null;
  private loadError: string | null = null;
  private cache = new Map<string, StoredSeries>();
  private formations = new Map<string, unknown>();

  constructor(private dir: string) {}

  private load(): SetupsFile | null {
    if (this.data || this.loadError) return this.data;
    const file = path.join(this.dir, "setups.json");
    if (!fs.existsSync(file)) {
      this.loadError = "missing";
      return null;
    }
    try {
      this.data = JSON.parse(fs.readFileSync(file, "utf8")) as SetupsFile;
    } catch (err) {
      this.loadError = (err as Error).message;
    }
    return this.data;
  }

  /** Drop cached state so a rebuilt dataset is picked up. */
  reload() {
    this.data = null;
    this.loadError = null;
    this.cache.clear();
    this.formations.clear();
  }

  status() {
    const d = this.load();
    if (!d)
      return {
        available: false,
        reason:
          this.loadError === "missing"
            ? "Objective-setup data has not been built on this machine."
            : `Objective-setup data could not be read: ${this.loadError}`,
        howTo: [
          "git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter ../stl-hackathon-2026-grid-starter",
          "(cd ../stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta)",
          "npm run grid:build",
        ],
      };
    return { available: true, generatedAt: d.generatedAt, source: d.source, games: d.games, spawns: d.spawns, teams: d.teams.length, evaluation: d.evaluation };
  }

  teams() {
    const d = this.load();
    if (!d) return null;
    return d.teams.map((t) => ({ id: t.id, name: t.name, games: t.games, events: t.events }));
  }

  team(id: string) {
    const d = this.load();
    if (!d) return null;
    const t = d.teams.find((x) => x.id === id);
    if (!t) return undefined;
    return { id: t.id, name: t.name, games: t.games, events: t.events, profile: t.profile, findings: t.findings, league: d.league, instances: t.instances };
  }

  /**
   * Counter-setup: league take rate for each number of players we could commit (0..5) at the spawn,
   * weighted by how often this team commits each count. Association, not causation; validated on 2026 spawns.
   */
  counter(teamId: string, kind: ObjectiveKind, gold: GoldState | "all") {
    const d = this.load();
    if (!d?.commits) return null;
    const t = d.teams.find((x) => x.id === teamId);
    if (!t) return undefined;
    const k = (t.profile as TeamSetupProfile).kinds.find((x) => x.kind === kind);
    if (!k || !k.n) return { kind, gold, team: t.name, spawns: 0, opponentHistogram: [0, 0, 0, 0, 0, 0], options: [], validation: (d.evaluation as { commitTable?: unknown }).commitTable ?? null };
    return {
      kind,
      gold,
      team: t.name,
      spawns: k.n,
      opponentHistogram: k.commitHistogram,
      options: counterSetup(d.commits[kind][gold], k.commitHistogram),
      validation: (d.evaluation as { commitTable?: unknown }).commitTable ?? null,
    };
  }

  /**
   * Find the GRID team behind a roster name from another source
   * (Leaguepedia "Cloud9" -> GRID "Cloud9 Kia"). Exact match first, then containment; most games wins.
   */
  matchTeam(name: string) {
    const d = this.load();
    if (!d) return null;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const n = norm(name);
    if (!n) return null;
    const exact = d.teams.find((t) => norm(t.name) === n);
    if (exact) return exact;
    const cands = d.teams.filter((t) => norm(t.name).startsWith(n) || n.startsWith(norm(t.name)) || norm(t.name).includes(n));
    return cands.sort((a, b) => b.games - a.games)[0] ?? null;
  }

  /** Compact macro summary of a team for the series workspace and the coach brief. */
  summary(name: string) {
    const t = this.matchTeam(name);
    if (!t) return null;
    const d = this.load()!;
    const league = d.league as { kinds: Array<{ kind: ObjectiveKind; takeRate: number; readyRate: number; concedeRate: number }> };
    const prof = t.profile as { kinds: Array<{ kind: ObjectiveKind; n: number; takeRate: number; readyRate: number; concedeRate: number; setupAdded: number; execution: number }> };
    return {
      setupTeamId: t.id,
      name: t.name,
      games: t.games,
      findings: (t.findings as Array<{ kind: ObjectiveKind; text: string; z: number; n: number }>).slice(0, 6),
      kinds: prof.kinds.map((k) => {
        const l = league.kinds.find((x) => x.kind === k.kind);
        return { kind: k.kind, n: k.n, takeRate: k.takeRate, leagueTakeRate: l?.takeRate ?? 0.5, readyRate: k.readyRate, leagueReadyRate: l?.readyRate ?? 0, concedeRate: k.concedeRate, setupAdded: k.setupAdded, execution: k.execution };
      }),
    };
  }

  private series(seriesId: string): StoredSeries | null {
    if (!/^\d+$/.test(seriesId)) return null;
    let s = this.cache.get(seriesId);
    if (!s) {
      const file = path.join(this.dir, "series", `${seriesId}.json`);
      if (!fs.existsSync(file)) return null;
      s = JSON.parse(fs.readFileSync(file, "utf8")) as StoredSeries;
      this.cache.set(seriesId, s);
      if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value!);
    }
    return s;
  }

  private findInstance(sum: InstanceSummary) {
    const s = this.series(sum.seriesId);
    const g = s?.games.find((x) => x.gameId === sum.gameId);
    const inst = g?.objectives.find((o) => o.npc === sum.npc && o.spawnAt === sum.spawnAt);
    return s && g && inst ? { s, g, inst } : null;
  }

  /** One objective instance, ready to replay: frames, rosters, kills and the xObj reading for both sides. */
  instance(teamId: string, index: number) {
    const d = this.load();
    if (!d) return null;
    const t = d.teams.find((x) => x.id === teamId);
    const sum = t?.instances[index];
    if (!t || !sum) return undefined;
    const found = this.findInstance(sum);
    if (!found) return undefined;
    const { s, g, inst } = found;
    const from = inst.frames[0]?.t ?? inst.spawnAt - 90;
    const to = inst.frames[inst.frames.length - 1]?.t ?? inst.spawnAt;
    const frames = [...inst.frames].sort((a, b) => a.t - b.t).filter((f, i, arr) => i === 0 || f.t !== arr[i - 1]!.t);
    return {
      summary: sum,
      event: s.event,
      stage: s.stage,
      patch: g.patch,
      winner: g.winner,
      blue: g.blue,
      red: g.red,
      kind: inst.kind,
      npc: inst.npc,
      pit: inst.pit,
      spawnAt: inst.spawnAt,
      takenAt: inst.takenAt,
      taker: inst.taker,
      split: inst.split ?? null,
      dragonsBefore: inst.dragonsBefore,
      frames,
      kills: g.kills.filter((k) => k.t >= from && k.t <= to),
      value: {
        blue: valueInstance(d.models, inst, "blue"),
        red: valueInstance(d.models, inst, "red"),
      },
    };
  }

  /**
   * Where a team's five players stood, per instance of one objective kind, either at
   * the spawn or 20 s before the take. Used for the formation map.
   */
  formation(teamId: string, kind: ObjectiveKind, moment: "spawn" | "play") {
    const d = this.load();
    if (!d) return null;
    const t = d.teams.find((x) => x.id === teamId);
    if (!t) return undefined;
    const key = `${teamId}:${kind}:${moment}`;
    const hit = this.formations.get(key);
    if (hit) return hit;
    const points: { x: number; y: number; role: number; won: boolean; side: MapSide; committed: boolean }[] = [];
    let instances = 0;
    let pit: [number, number] | null = null;
    t.instances.forEach((sum) => {
      if (sum.kind !== kind || !sum.taker) return;
      if (moment === "play" && sum.takenAt === null) return;
      const found = this.findInstance(sum);
      if (!found) return;
      const { inst } = found;
      const at = moment === "spawn" ? inst.spawnAt : inst.takenAt! - PLAY_OFFSET;
      const f = frameAt(inst.frames, at);
      if (!f) return;
      instances++;
      pit ??= inst.pit;
      const off = sum.side === "blue" ? 0 : 5;
      const pres = presence(f, sum.side, inst.pit);
      for (let r = 0; r < 5; r++) {
        if (!f.alive[off + r]) continue;
        const [x, y] = f.pos[off + r]!;
        points.push({ x: x!, y: y!, role: r, won: inst.taker === sum.side, side: sum.side, committed: pres.present.includes(r) });
      }
    });
    const out = { team: t.name, kind, moment, instances, pit, points };
    this.formations.set(key, out);
    return out;
  }
}
