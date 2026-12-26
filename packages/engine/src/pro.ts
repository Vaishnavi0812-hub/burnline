import type { PoolEntry, Role, Team, Tier } from "./types.js";
import { ROLES } from "./types.js";

/** One professional game compiled from Leaguepedia (CC BY-SA 3.0). */
export interface ProGame {
  id: string;
  matchId: string;
  date: string; // "YYYY-MM-DD HH:MM:SS" UTC
  patch: string;
  league: string;
  tournament: string;
  game: number; // game number inside the match
  blue: ProSide;
  red: ProSide;
  winner: "blue" | "red";
  /** Full 20-step draft in tournament order, when Leaguepedia has it. */
  order: Array<{ type: "b" | "p"; side: "b" | "r"; championId: string }> | null;
}
export interface ProSide {
  team: string;
  picks: Array<{ championId: string; role: Role; player: string }>;
  bans: string[];
}
export interface ProDatasetMeta {
  source: string;
  license: string;
  attribution: string;
  compiledAt: string;
  games: number;
  gamesWithDraftOrder: number;
  series: number;
  multiGameSeries: number;
  multiGameSeriesWithNoRepeatedPick: number;
  dateRange: [string, string];
  leagues: string[];
  unresolvedChampions: Record<string, number>;
}

export interface ProTeamSummary {
  name: string;
  games: number;
  wins: number;
  lastPlayed: string;
  leagues: string[];
}

export function listProTeams(games: ProGame[]): ProTeamSummary[] {
  const m = new Map<string, ProTeamSummary & { lg: Set<string> }>();
  for (const g of games)
    for (const s of ["blue", "red"] as const) {
      const name = g[s].team;
      const t = m.get(name) ?? { name, games: 0, wins: 0, lastPlayed: "", leagues: [], lg: new Set<string>() };
      t.games++;
      if (g.winner === s) t.wins++;
      if (g.date > t.lastPlayed) t.lastPlayed = g.date;
      t.lg.add(g.league);
      m.set(name, t);
    }
  return [...m.values()]
    .map(({ lg, ...t }) => ({ ...t, leagues: [...lg] }))
    .sort((a, b) => b.lastPlayed.localeCompare(a.lastPlayed));
}

/**
 * Comfort tier from an observed pro record. Pros play few champions many times, so the tier reflects
 * how much a player has relied on the champion (share of their games) and their shrunk win rate.
 */
export function tierFromRecord(games: number, wins: number, playerTotal: number): Tier {
  const share = playerTotal ? games / playerTotal : 0;
  const wr = (wins + 2.5) / (games + 5);
  if ((games >= 6 && wr >= 0.5) || share >= 0.12) return "S";
  if (games >= 4 || share >= 0.07) return "A";
  if (games >= 2) return "B";
  return "C";
}

export interface ProTeamOptions {
  /** Roster is the most frequent player per role over this many of the team's latest games. */
  rosterWindow?: number;
  /** Only count champion records on or after this date (YYYY-MM-DD). */
  since?: string;
  /** Drop pool entries with fewer games than this. */
  minGames?: number;
}

/** Build a Burnline team from real pro games: current roster + each player's real champion pool. */
export function buildProTeam(games: ProGame[], teamName: string, opts: ProTeamOptions = {}): Team {
  const { rosterWindow = 15, since = "", minGames = 1 } = opts;
  const teamGames = games.filter((g) => g.blue.team === teamName || g.red.team === teamName).sort((a, b) => b.date.localeCompare(a.date));
  if (!teamGames.length) throw new Error(`No pro games found for ${teamName}`);
  const counts = new Map<Role, Map<string, number>>();
  for (const g of teamGames.slice(0, rosterWindow)) {
    const side = g.blue.team === teamName ? g.blue : g.red;
    for (const p of side.picks) {
      const m = counts.get(p.role) ?? new Map<string, number>();
      m.set(p.player, (m.get(p.player) ?? 0) + 1);
      counts.set(p.role, m);
    }
  }
  const tag = teamName
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 4)
    .toUpperCase() || teamName.slice(0, 3).toUpperCase();

  const players = ROLES.map((role) => {
    const m = counts.get(role);
    const handle = m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0]![0] : `${role.toLowerCase()}?`;
    // The player's champion record across ALL their pro games (any team) in the window, in this role.
    const rec = new Map<string, { games: number; wins: number }>();
    let total = 0;
    for (const g of games) {
      if (since && g.date < since) continue;
      for (const s of ["blue", "red"] as const) {
        const p = g[s].picks.find((x) => x.player === handle && x.role === role);
        if (!p) continue;
        total++;
        const r = rec.get(p.championId) ?? { games: 0, wins: 0 };
        r.games++;
        if (g.winner === s) r.wins++;
        rec.set(p.championId, r);
      }
    }
    const pool: PoolEntry[] = [...rec.entries()]
      .filter(([, r]) => r.games >= minGames)
      .sort((a, b) => b[1].games - a[1].games)
      .map(([championId, r]) => ({ championId, tier: tierFromRecord(r.games, r.wins, total), games: r.games, wins: r.wins, source: "leaguepedia" as const }));
    return { id: `pro-${slug(teamName)}-${role.toLowerCase()}`, handle, role, pool };
  });

  return {
    id: `pro-${slug(teamName)}`,
    name: teamName,
    tag,
    source: "leaguepedia",
    notes: `Built from ${teamGames.length} pro games on Leaguepedia (CC BY-SA 3.0). Roster = most frequent player per role in the last ${Math.min(rosterWindow, teamGames.length)} games${since ? `; pools since ${since}` : ""}.`,
    players,
  };
}

export function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
