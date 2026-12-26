import type { Champion, EngineWeights, Role, Series, SimulationResult, Team, TeamScout } from "@burnline/engine";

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
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface Health {
  ok: boolean;
  ddragon: { version: string; source: "live" | "cache"; champions: number };
  grid: { configured: boolean; verified: boolean };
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

export interface GridImport {
  teamName: string;
  gamesCounted: number;
  seriesScanned: number;
  seriesRequested: number;
  players: Array<{ gridPlayerId: string; handle: string; games: number; champions: Array<{ championId: string; games: number; wins: number; suggestedTier: "S" | "A" | "B" | "C" }> }>;
  topBans: Array<{ championId: string; count: number }>;
  unresolvedChampions: string[];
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
  gridTeams: (q: string) => req<Array<{ id: string; name: string; nameShortened?: string }>>("GET", `/api/grid/teams?q=${encodeURIComponent(q)}`),
  gridImport: (gridTeamId: string, seriesCount: number) => req<GridImport>("POST", "/api/grid/import", { gridTeamId, seriesCount }),
};
