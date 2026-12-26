import type { Champion, EngineWeights, Finding, Frame, InstanceValue, MapSide, Metrics, ObjectiveKind, Role, Series, SimulationResult, Team, TeamScout, TeamSetupProfile } from "@burnline/engine";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the Burnline server. Is it running?");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  // Hosted deployments gate GRID-derived data behind a token: ask the shell to show the access form.
  if (res.status === 401 && data?.needsAccess && typeof window !== "undefined") window.dispatchEvent(new Event("burnline:access-required"));
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface Health {
  ok: boolean;
  ddragon: { version: string; source: "live" | "cache"; champions: number };
  pro: { available: boolean; games?: number };
  access: AccessStatus;
  setups: { available: boolean; games?: number };
  ai: { available: boolean; reason: string };
}

export interface BriefContent {
  headline: string;
  situation: string;
  priorities: Array<{ title: string; detail: string }>;
  threats: string[];
  banPlan: Array<{ champion: string; reason: string }>;
  caution: string;
}
export interface Brief {
  generator: "claude" | "template";
  model?: string;
  createdAt: string;
  gameNumber: number;
  content: BriefContent;
  note?: string;
  packet?: unknown;
}

export interface SetupEvaluation {
  trainUntil: string;
  train: number;
  test: number;
  baseline: Metrics;
  pre: Metrics;
  setup: Metrics;
  byKind: Array<{ kind: ObjectiveKind; n: number; pre: Metrics; setup: Metrics }>;
}
export type SetupStatus =
  | { available: true; generatedAt: string; source: string; games: number; spawns: number; teams: number; evaluation: SetupEvaluation }
  | { available: false; reason: string; howTo: string[] };
export interface SetupTeamSummary {
  id: string;
  name: string;
  games: number;
  events: string[];
}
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
export interface SetupTeam extends SetupTeamSummary {
  profile: TeamSetupProfile;
  findings: Finding[];
  league: TeamSetupProfile;
  instances: InstanceSummary[];
}
export interface GridRoster {
  teamId: string;
  name: string;
  players: Array<{ id: string; name: string; champion: string }>;
}
export interface SetupInstance {
  summary: InstanceSummary;
  event: string;
  stage: string;
  patch: string;
  winner: MapSide | null;
  blue: GridRoster;
  red: GridRoster;
  kind: ObjectiveKind;
  npc: string;
  pit: [number, number];
  spawnAt: number;
  takenAt: number | null;
  taker: MapSide | null;
  split: [number, number] | null;
  dragonsBefore: [number, number];
  frames: Frame[];
  kills: Array<{ t: number; killer: number; victim: number; x: number; y: number }>;
  value: { blue: InstanceValue | null; red: InstanceValue | null };
}
export interface Formation {
  team: string;
  kind: ObjectiveKind;
  moment: "spawn" | "play";
  instances: number;
  pit: [number, number] | null;
  points: Array<{ x: number; y: number; role: number; won: boolean; side: MapSide; committed: boolean }>;
}

export type TeamInput = Omit<Team, "id" | "players"> & { players: Array<Omit<Team["players"][number], "id"> & { id?: string }> };

export const api = {
  health: () => req<Health>("GET", "/api/health"),
  champions: () => req<{ version: string; champions: Champion[] }>("GET", "/api/champions"),
  teams: () => req<Team[]>("GET", "/api/teams"),
  team: (id: string) => req<Team>("GET", `/api/teams/${id}`),
  createTeam: (t: TeamInput) => req<Team>("POST", "/api/teams", t),
  updateTeam: (id: string, t: TeamInput) => req<Team>("PUT", `/api/teams/${id}`, t),
  deleteTeam: (id: string) => req<void>("DELETE", `/api/teams/${id}`),
  importCsv: (id: string, csv: string, mode: "merge" | "replace") => req<{ team: Team; imported: number; errors: string[] }>("POST", `/api/teams/${id}/import-csv`, { csv, mode }),
  seriesList: () => req<Series[]>("GET", "/api/series"),
  series: (id: string) => req<Series>("GET", `/api/series/${id}`),
  createSeries: (b: { name?: string; teamAId: string; teamBId: string; bestOf: 1 | 3 | 5; fearless: Series["fearless"] }) => req<Series>("POST", "/api/series", b),
  deleteSeries: (id: string) => req<void>("DELETE", `/api/series/${id}`),
  nextGame: (id: string, blueTeamId?: string) => req<Series>("POST", `/api/series/${id}/games`, { blueTeamId }),
  act: (id: string, n: number, championId: string, role?: Role) => req<Series>("POST", `/api/series/${id}/games/${n}/actions`, { championId, role }),
  undo: (id: string, n: number) => req<Series>("POST", `/api/series/${id}/games/${n}/undo`),
  winner: (id: string, n: number, teamId: string | null) => req<Series>("POST", `/api/series/${id}/games/${n}/winner`, { teamId }),
  simulate: (id: string, weights: EngineWeights, iterations: number) => req<SimulationResult>("POST", `/api/series/${id}/simulate`, { weights, iterations }),
  scout: (id: string, team: string, p: number) => req<TeamScout>("GET", `/api/series/${id}/scout?team=${encodeURIComponent(team)}&p=${p}`),
  latestBrief: (id: string) => req<Brief | null>("GET", `/api/series/${id}/brief`),
  brief: (id: string, weights: EngineWeights) => req<Brief>("POST", `/api/series/${id}/brief`, { weights, withSimulation: true }),
  seriesSetups: (id: string) =>
    req<{
      available: boolean;
      teams: Array<{
        teamId: string;
        teamName: string;
        setup: {
          setupTeamId: string;
          name: string;
          games: number;
          findings: Finding[];
          kinds: Array<{ kind: ObjectiveKind; n: number; takeRate: number; leagueTakeRate: number; readyRate: number; leagueReadyRate: number; concedeRate: number; setupAdded: number; execution: number }>;
        } | null;
      }>;
    }>("GET", `/api/series/${id}/setups`),
  proStatus: () => req<{ available: boolean; games?: number; teams?: number; attribution?: string }>("GET", "/api/pro/status"),
  proLedger: (team = "Cloud9") =>
    req<{ matchId: string; tournament: string; date: string; teams: string[]; distinctChampions: number; games: Array<{ game: number; blue: string; red: string; winner: "blue" | "red"; picks: string[] }>; attribution: string; erosion: { series: number; byGame: Array<{ game: number; n: number; meanBurnedComfort: number }> } | null }>("GET", `/api/pro/ledger?team=${encodeURIComponent(team)}`),
  forecast: (seriesId: string) => req<Forecast>("GET", `/api/series/${seriesId}/forecast`),
  proRecords: () => req<ProRecordsResponse>("GET", "/api/pro/records"),
  unlock: (token: string) => req<AccessStatus>("POST", "/api/access", { token }),
  lock: () => req<void>("DELETE", "/api/access"),
  proTeams: (q: string) => req<Array<{ name: string; games: number; wins: number; lastPlayed: string; leagues: string[] }>>("GET", `/api/pro/teams?q=${encodeURIComponent(q)}`),
  proImport: (name: string) => req<{ team: Team; dropped: string[]; updated: boolean }>("POST", "/api/pro/import", { name }),
  setupStatus: () => req<SetupStatus>("GET", "/api/setups/status"),
  setupTeams: () => req<SetupTeamSummary[]>("GET", "/api/setups/teams"),
  setupTeam: (id: string) => req<SetupTeam>("GET", `/api/setups/teams/${encodeURIComponent(id)}`),
  setupInstance: (id: string, index: number) => req<SetupInstance>("GET", `/api/setups/teams/${encodeURIComponent(id)}/instances/${index}`),
  counterSetup: (id: string, kind: ObjectiveKind, gold: "all" | "ahead" | "even" | "behind") =>
    req<CounterSetup>("GET", `/api/setups/teams/${encodeURIComponent(id)}/counter?kind=${kind}&gold=${gold}`),
  formation: (id: string, kind: ObjectiveKind, moment: "spawn" | "play") =>
    req<Formation>("GET", `/api/setups/teams/${encodeURIComponent(id)}/formation?kind=${kind}&moment=${moment}`),
};

export interface Forecast {
  gameNumber: number;
  step: number;
  type: "pick" | "ban";
  teamId: string;
  predictions: Array<{ championId: string; p: number }>;
  coverage: { actingPlayersInProData: number; opponentPlayersInProData: number; teamInProData: boolean };
  backtest: { testGames: number; hit1?: number; hit5?: number; hit10?: number };
}

export interface ProRecordsResponse {
  asOf: string;
  records: { champ: Record<string, [number, number]>; matchup: Record<string, [number, number]>; synergy: Record<string, [number, number]> };
  evidence: { testGames: number; results: Record<string, { auc: number; logLoss: number; n: number }> };
  attribution: string;
}

export interface CounterSetup {
  kind: ObjectiveKind;
  gold: "all" | "ahead" | "even" | "behind";
  team: string;
  spawns: number;
  opponentHistogram: number[];
  options: Array<{ committed: number; takeRate: number; support: number }>;
  validation: { auc: number; logLoss: number; n: number } | null;
}

export interface AccessStatus {
  required: boolean;
  scope: "grid" | "all";
  authorized: boolean;
  gridAllowed: boolean;
}
