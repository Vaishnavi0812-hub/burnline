/**
 * GRID esports data adapter (official LoL esports data, available to hackathon entrants).
 *
 * STATUS: written against GRID's documented Central Data + Series State GraphQL APIs but NOT yet
 * verified against a live key. Every query lives in this file so a schema mismatch is a
 * one-file fix; errors from GRID are surfaced verbatim to the UI. Requires GRID_API_KEY.
 */
import type { Tier } from "@burnline/engine";

export const LOL_TITLE_ID = "3";

export const QUERIES = {
  teams: `query BurnlineTeams($name: String!) {
  teams(filter: { name: { contains: $name } }, first: 10) {
    edges { node { id name nameShortened } }
  }
}`,
  teamSeries: `query BurnlineTeamSeries($teamId: ID!, $first: Int!) {
  allSeries(
    filter: { teamId: $teamId, titleId: ${LOL_TITLE_ID}, types: ESPORTS }
    orderBy: StartTimeScheduled
    orderDirection: DESC
    first: $first
  ) {
    edges { node { id startTimeScheduled tournament { name } } }
  }
}`,
  seriesState: `query BurnlineSeriesState($id: ID!) {
  seriesState(id: $id) {
    id
    finished
    games {
      sequenceNumber
      finished
      draftActions { sequenceNumber type drafter { id type } draftable { id type name } }
      teams { id name won players { id name character { id name } } }
    }
  }
}`,
};

export class GridError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

type Fetch = typeof fetch;

export class GridClient {
  constructor(
    private apiKey: string,
    private centralUrl: string,
    private seriesStateUrl: string,
    private fetchImpl: Fetch = fetch,
  ) {}

  get configured() {
    return Boolean(this.apiKey);
  }

  private async gql<T>(url: string, query: string, variables: Record<string, unknown>): Promise<T> {
    if (!this.apiKey) throw new GridError("GRID_API_KEY is not set on the server", 400);
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": this.apiKey },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 401 || res.status === 403) throw new GridError("GRID rejected the API key", 401);
    if (res.status === 429) throw new GridError("GRID rate limit reached; wait and retry", 429);
    if (!res.ok) throw new GridError(`GRID returned HTTP ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (body.errors?.length) throw new GridError(`GRID GraphQL error: ${body.errors.map((e) => e.message).join("; ")}`);
    if (!body.data) throw new GridError("GRID returned no data");
    return body.data;
  }

  async searchTeams(name: string) {
    const d = await this.gql<{ teams: { edges: Array<{ node: { id: string; name: string; nameShortened?: string } }> } }>(
      this.centralUrl,
      QUERIES.teams,
      { name },
    );
    return d.teams.edges.map((e) => e.node);
  }

  async recentSeriesIds(teamId: string, first: number) {
    const d = await this.gql<{ allSeries: { edges: Array<{ node: { id: string; startTimeScheduled: string; tournament?: { name: string } } }> } }>(
      this.centralUrl,
      QUERIES.teamSeries,
      { teamId, first },
    );
    return d.allSeries.edges.map((e) => e.node);
  }

  async seriesState(id: string) {
    const d = await this.gql<{ seriesState: GridSeriesState }>(this.seriesStateUrl, QUERIES.seriesState, { id });
    return d.seriesState;
  }

  /** Pull a team's recent series and aggregate per-player champion records. */
  async importTeam(teamId: string, seriesCount: number, resolveChampion: (name: string) => string | undefined) {
    const series = await this.recentSeriesIds(teamId, seriesCount);
    const states: GridSeriesState[] = [];
    for (const s of series) {
      try {
        states.push(await this.seriesState(s.id));
      } catch (e) {
        if (e instanceof GridError && e.status === 429) throw e;
        // skip series without state (e.g. not yet played) but keep importing the rest
      }
    }
    return { ...aggregateTeam(teamId, states, resolveChampion), seriesScanned: states.length, seriesRequested: series.length };
  }
}

export interface GridSeriesState {
  id: string;
  finished: boolean;
  games: Array<{
    sequenceNumber: number;
    finished: boolean;
    draftActions?: Array<{ sequenceNumber: number | string; type: string; drafter: { id: string; type: string }; draftable: { id: string; type: string; name: string } }>;
    teams: Array<{ id: string; name: string; won: boolean; players: Array<{ id: string; name: string; character?: { id: string; name: string } | null }> }>;
  }>;
}

export interface ImportedPlayer {
  gridPlayerId: string;
  handle: string;
  games: number;
  champions: Array<{ championId: string; games: number; wins: number; suggestedTier: Tier }>;
}

/** Suggested comfort tier from an observed record. Coaches review and override these in the UI. */
export function suggestTier(games: number, wins: number): Tier {
  const wr = games ? wins / games : 0;
  if (games >= 6 && wr >= 0.55) return "S";
  if (games >= 4) return "A";
  if (games >= 2) return "B";
  return "C";
}

/** Pure aggregation so it can be unit-tested without the network. */
export function aggregateTeam(teamId: string, states: GridSeriesState[], resolveChampion: (name: string) => string | undefined) {
  const players = new Map<string, { handle: string; games: number; champs: Map<string, { games: number; wins: number }> }>();
  const bans = new Map<string, number>();
  const unresolved = new Set<string>();
  let teamName = "";
  let gamesCounted = 0;
  for (const s of states)
    for (const g of s.games) {
      if (!g.finished) continue;
      const t = g.teams.find((x) => x.id === teamId);
      if (!t) continue;
      teamName = t.name;
      gamesCounted++;
      for (const p of t.players) {
        if (!p.character?.name) continue;
        const champ = resolveChampion(p.character.name);
        if (!champ) {
          unresolved.add(p.character.name);
          continue;
        }
        const rec = players.get(p.id) ?? { handle: p.name, games: 0, champs: new Map() };
        rec.games++;
        const c = rec.champs.get(champ) ?? { games: 0, wins: 0 };
        c.games++;
        if (t.won) c.wins++;
        rec.champs.set(champ, c);
        players.set(p.id, rec);
      }
      for (const a of g.draftActions ?? []) {
        if (a.type?.toLowerCase() !== "ban" || a.drafter?.id !== teamId) continue;
        const champ = resolveChampion(a.draftable?.name ?? "");
        if (champ) bans.set(champ, (bans.get(champ) ?? 0) + 1);
      }
    }
  const imported: ImportedPlayer[] = [...players.entries()]
    .map(([gridPlayerId, p]) => ({
      gridPlayerId,
      handle: p.handle,
      games: p.games,
      champions: [...p.champs.entries()]
        .map(([championId, r]) => ({ championId, games: r.games, wins: r.wins, suggestedTier: suggestTier(r.games, r.wins) }))
        .sort((a, b) => b.games - a.games),
    }))
    .sort((a, b) => b.games - a.games);
  return {
    teamName,
    gamesCounted,
    players: imported,
    topBans: [...bans.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([championId, count]) => ({ championId, count })),
    unresolvedChampions: [...unresolved],
  };
}
