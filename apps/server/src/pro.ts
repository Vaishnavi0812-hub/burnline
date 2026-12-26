/**
 * Public pro-match data compiled from Leaguepedia (CC BY-SA 3.0), committed in
 * data/pro/. Used to build real rosters and champion pools for the Fearless
 * planner. Unlike the GRID hackathon data, this may be published.
 */
import fs from "node:fs";
import path from "node:path";
import { buildProTeam, listProTeams, type ProGame, type ProTeamSummary, type Team } from "@burnline/engine";

export const PRO_ATTRIBUTION = "Pro match data © Leaguepedia contributors (lol.fandom.com), CC BY-SA 3.0.";

export class ProData {
  private games: ProGame[] | null = null;
  private teams: ProTeamSummary[] | null = null;
  private meta: Record<string, unknown> | null = null;

  constructor(private dir: string) {}

  private load() {
    if (this.games) return this.games;
    const file = path.join(this.dir, "games.json");
    if (!fs.existsSync(file)) return null;
    this.games = JSON.parse(fs.readFileSync(file, "utf8")) as ProGame[];
    const metaFile = path.join(this.dir, "meta.json");
    this.meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, "utf8")) : null;
    this.teams = listProTeams(this.games);
    return this.games;
  }

  status() {
    const g = this.load();
    if (!g) return { available: false as const };
    return { available: true as const, games: g.length, teams: this.teams!.length, dateRange: this.meta?.dateRange ?? null, attribution: PRO_ATTRIBUTION };
  }

  search(q: string, limit = 25): ProTeamSummary[] {
    if (!this.load()) return [];
    const n = q.trim().toLowerCase();
    return this.teams!.filter((t) => !n || t.name.toLowerCase().includes(n))
      .sort((a, b) => b.lastPlayed.localeCompare(a.lastPlayed))
      .slice(0, limit);
  }

  /** Roster from the team's recent games; pools from each player's last 12 months of pro games in that role. */
  team(name: string): Team | null {
    const g = this.load();
    if (!g) return null;
    const summary = this.teams!.find((t) => t.name === name);
    if (!summary) return null;
    const last = new Date(summary.lastPlayed.replace(" ", "T") + "Z");
    const since = new Date(last.getTime() - 365 * 86400_000).toISOString().slice(0, 10);
    return buildProTeam(g, name, { since, rosterWindow: 15 });
  }

  /**
   * A real Fearless series that went the distance, for the burn-ledger visual:
   * the latest full-length series involving `team` (default Cloud9), else the latest full-length series overall.
   */
  ledger(team = "Cloud9") {
    const g = this.load();
    if (!g) return null;
    const byMatch = new Map<string, ProGame[]>();
    for (const x of g) {
      const list = byMatch.get(x.matchId) ?? [];
      list.push(x);
      byMatch.set(x.matchId, list);
    }
    const full = [...byMatch.values()].filter((s) => s.length === 5).sort((a, b) => b[0]!.date.localeCompare(a[0]!.date));
    const needle = team.toLowerCase();
    const pick = full.find((s) => s.some((x) => x.blue.team.toLowerCase().includes(needle) || x.red.team.toLowerCase().includes(needle))) ?? full[0];
    if (!pick) return null;
    pick.sort((a, b) => a.game - b.game);
    const champions = new Set(pick.flatMap((x) => [...x.blue.picks, ...x.red.picks].map((p) => p.championId)));
    return {
      matchId: pick[0]!.matchId,
      tournament: pick[0]!.tournament,
      date: pick[0]!.date,
      teams: [...new Set([pick[0]!.blue.team, pick[0]!.red.team])],
      distinctChampions: champions.size,
      games: pick.map((x) => ({ game: x.game, blue: x.blue.team, red: x.red.team, winner: x.winner, picks: [...x.blue.picks, ...x.red.picks].map((p) => p.championId) })),
      attribution: PRO_ATTRIBUTION,
    };
  }
}
