/**
 * Public pro-match data compiled from Leaguepedia (CC BY-SA 3.0), committed in
 * data/pro/. Used to build real rosters and champion pools for the Fearless
 * planner. Unlike the GRID hackathon data, this may be published.
 */
import fs from "node:fs";
import path from "node:path";
import {
  DraftIndex,
  ROLES,
  buildProTeam,
  gameTime,
  legalChampions,
  listProTeams,
  nextStep,
  opponentOf,
  scoreSituation,
  sideTeam,
  situationFeatures,
  type DraftModel,
  type GameRecord,
  type ProGame,
  type ProTeamSummary,
  type Role,
  type Series,
  type Team,
} from "@burnline/engine";

export const PRO_ATTRIBUTION = "Pro match data © Leaguepedia contributors (lol.fandom.com), CC BY-SA 3.0.";

export class ProData {
  private games: ProGame[] | null = null;
  private teams: ProTeamSummary[] | null = null;
  private meta: Record<string, unknown> | null = null;
  private index: DraftIndex | null = null;
  private model: { pick: DraftModel; ban: DraftModel; results: Record<string, Record<string, { all: Record<string, number> }>>; testGames: number } | null = null;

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
      erosion: this.erosion(),
    };
  }

  /** Share of top-5 comfort champions already burned by game number (from tools/predict/fearless-cost.ts), if computed. */
  private erosion(): { series: number; byGame: Array<{ game: number; n: number; meanBurnedComfort: number }> } | null {
    const file = path.join(this.dir, "fearless-cost.json");
    if (!fs.existsSync(file)) return null;
    const o = JSON.parse(fs.readFileSync(file, "utf8"));
    return { series: o.series, byGame: o.byGame };
  }

  /** Learned draft model (data/pro/draft-model.json, from `npm run pro:backtest`) and the index it reads. */
  private forecaster() {
    const g = this.load();
    const file = path.join(this.dir, "draft-model.json");
    if (!g || !fs.existsSync(file)) return null;
    if (!this.model) {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      this.model = { pick: raw.model.pick, ban: raw.model.ban, results: raw.results, testGames: raw.testGames };
    }
    if (!this.index) {
      const sorted = [...g].sort((a, b) => gameTime(a) - gameTime(b));
      const idx = new DraftIndex();
      for (const x of sorted) idx.add(x);
      idx.advance(gameTime(sorted[sorted.length - 1]!));
      this.index = idx;
    }
    return { index: this.index, model: this.model };
  }

  /**
   * Probability of each legal champion being the acting team's next pick or ban, from the learned model.
   * Players are matched to pro data by handle; a roster with no pro history still gets meta and role-fit signals.
   */
  forecast(series: Series, game: GameRecord, teams: Team[], allChampionIds: string[], limit = 10) {
    const f = this.forecaster();
    const step = nextStep(game);
    if (!f || !step) return null;
    const actingId = sideTeam(game, step.side);
    const otherId = opponentOf(series, actingId);
    const acting = teams.find((t) => t.id === actingId)!;
    const other = teams.find((t) => t.id === otherId)!;
    const otherSide = step.side === "blue" ? "red" : "blue";
    const players = (t: Team) => Object.fromEntries(t.players.filter((p) => p.handle).map((p) => [p.role, p.handle])) as Partial<Record<Role, string>>;
    const filled = (side: string) => game.actions.filter((a) => a.side === side && a.type === "pick" && a.role).map((a) => a.role!);
    const candidates = legalChampions(series, game, actingId, allChampionIds);
    const unavailable = new Set(allChampionIds.filter((c) => !candidates.includes(c)));
    const X = situationFeatures(
      f.index,
      { team: acting.name, opponent: other.name, ownPlayers: players(acting), oppPlayers: players(other), ownFilled: filled(step.side), oppFilled: filled(otherSide), unavailable },
      candidates,
    );
    const p = scoreSituation(step.type === "pick" ? f.model.pick : f.model.ban, X, candidates.length);
    const order = candidates.map((c, i) => ({ championId: c, p: p[i]! })).sort((a, b) => b.p - a.p);
    const known = (t: Team) => ROLES.filter((r) => { const h = players(t)[r]; return !!h && f.index.player.has(`${h}|${r}`); }).length;
    const metric = f.model.results[step.type]?.["Burnline model"]?.all ?? {};
    return {
      gameNumber: game.number,
      step: step.index,
      type: step.type,
      teamId: actingId,
      predictions: order.slice(0, limit),
      coverage: { actingPlayersInProData: known(acting), opponentPlayersInProData: known(other), teamInProData: f.index.teamGames.has(acting.name) },
      backtest: { testGames: f.model.testGames, hit1: metric.hit1, hit5: metric.hit5, hit10: metric.hit10 },
    };
  }

  /** Raw pro records (champion in role, lane matchups, same-team pairs) from tools/predict/strength.ts, with the test that shows they are context, not predictors. */
  records() {
    const file = path.join(this.dir, "strength.json");
    if (!fs.existsSync(file)) return null;
    const o = JSON.parse(fs.readFileSync(file, "utf8"));
    return { asOf: o.asOf, records: o.records, evidence: { testGames: o.testGames, results: o.results }, attribution: PRO_ATTRIBUTION };
  }
}
