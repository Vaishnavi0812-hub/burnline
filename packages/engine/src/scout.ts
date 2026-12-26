import type { Series, Team } from "./types.js";
import { fearlessLocks } from "./draft.js";
import { COMFORT, futureGameWeights, proficiency, removalLoss } from "./value.js";

export interface PlayerScout {
  playerId: string;
  handle: string;
  role: string;
  /** comfort (>= B tier) champions still available in the given game */
  comfortLeft: number;
  comfortTotal: number;
  /** Games remaining in the series (worst case) minus comfort champions left. Negative = runway shortfall. */
  runway: number;
  /** Share of the player's comfort value carried by their top 3 champions (0..1). High = steal-vulnerable. */
  concentration: number;
  available: Array<{ championId: string; value: number }>;
  burned: Array<{ championId: string; value: number }>;
}

export interface TeamScout {
  teamId: string;
  gameNumber: number;
  players: PlayerScout[];
  /** Champions whose removal costs this team the most future comfort (target these with picks under hard Fearless). */
  denialTargets: Array<{ championId: string; loss: number; playerHandle: string; role: string }>;
  /** Champions playable by 2+ of this team's players at >= B tier. */
  flexPicks: Array<{ championId: string; players: string[] }>;
  dataSources: Record<string, number>;
}

/** Remaining games (including the one about to be played) in the worst case. */
function gamesLeftWorstCase(series: Series): number {
  const decided = series.games.filter((g) => g.winnerTeamId).length;
  return Math.max(0, series.bestOf - decided);
}

export function scoutTeam(series: Series, team: Team, gameNumber: number, winProbability = 0.5): TeamScout {
  const locks = fearlessLocks(series, team.id, gameNumber);
  const w = [1, ...futureGameWeights(series, winProbability)]; // current game + future games
  const left = gamesLeftWorstCase(series);
  const dataSources: Record<string, number> = {};
  const lossByChamp = new Map<string, { loss: number; playerHandle: string; role: string }>();
  const flex = new Map<string, string[]>();

  const players: PlayerScout[] = team.players.map((p) => {
    const all = p.pool.map((e) => ({ championId: e.championId, value: proficiency(e) })).sort((a, b) => b.value - a.value);
    for (const e of p.pool) dataSources[e.source] = (dataSources[e.source] ?? 0) + 1;
    const available = all.filter((c) => !locks.has(c.championId));
    const burned = all.filter((c) => locks.has(c.championId));
    const comfortAvail = available.filter((c) => c.value >= COMFORT);
    const comfortSum = comfortAvail.reduce((s, c) => s + c.value, 0);
    const top3 = comfortAvail.slice(0, 3).reduce((s, c) => s + c.value, 0);
    const vals = available.map((c) => c.value);
    available.forEach((c, i) => {
      const loss = removalLoss(vals, i, w);
      const prev = lossByChamp.get(c.championId);
      if (loss > 0 && (!prev || prev.loss < loss)) lossByChamp.set(c.championId, { loss, playerHandle: p.handle, role: p.role });
      if (c.value >= COMFORT) flex.set(c.championId, [...(flex.get(c.championId) ?? []), p.handle]);
    });
    return {
      playerId: p.id,
      handle: p.handle,
      role: p.role,
      comfortLeft: comfortAvail.length,
      comfortTotal: all.filter((c) => c.value >= COMFORT).length,
      runway: comfortAvail.length - left,
      concentration: comfortSum > 0 ? top3 / comfortSum : 1,
      available,
      burned,
    };
  });

  const denialTargets = [...lossByChamp.entries()]
    .map(([championId, v]) => ({ championId, ...v }))
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 8);
  const flexPicks = [...flex.entries()]
    .filter(([, ps]) => ps.length >= 2)
    .map(([championId, ps]) => ({ championId, players: ps }));

  return { teamId: team.id, gameNumber, players, denialTargets, flexPicks, dataSources };
}
