import type { DraftAction, GameRecord, Role, Series, Side, Team } from "./types.js";
import { ROLES } from "./types.js";

/**
 * Standard professional tournament draft order (20 actions):
 * Ban phase 1:  B R B R B R
 * Pick phase 1: B | R R | B B | R
 * Ban phase 2:  R B R B
 * Pick phase 2: R | B B | R
 */
export const DRAFT_ORDER: ReadonlyArray<{ type: "ban" | "pick"; side: Side; phase: 1 | 2 }> = [
  { type: "ban", side: "blue", phase: 1 },
  { type: "ban", side: "red", phase: 1 },
  { type: "ban", side: "blue", phase: 1 },
  { type: "ban", side: "red", phase: 1 },
  { type: "ban", side: "blue", phase: 1 },
  { type: "ban", side: "red", phase: 1 },
  { type: "pick", side: "blue", phase: 1 },
  { type: "pick", side: "red", phase: 1 },
  { type: "pick", side: "red", phase: 1 },
  { type: "pick", side: "blue", phase: 1 },
  { type: "pick", side: "blue", phase: 1 },
  { type: "pick", side: "red", phase: 1 },
  { type: "ban", side: "red", phase: 2 },
  { type: "ban", side: "blue", phase: 2 },
  { type: "ban", side: "red", phase: 2 },
  { type: "ban", side: "blue", phase: 2 },
  { type: "pick", side: "red", phase: 2 },
  { type: "pick", side: "blue", phase: 2 },
  { type: "pick", side: "blue", phase: 2 },
  { type: "pick", side: "red", phase: 2 },
];

export const DRAFT_LENGTH = DRAFT_ORDER.length;

export function teamSide(game: GameRecord, teamId: string): Side {
  if (game.blueTeamId === teamId) return "blue";
  if (game.redTeamId === teamId) return "red";
  throw new Error(`Team ${teamId} is not playing game ${game.number}`);
}

export function sideTeam(game: GameRecord, side: Side): string {
  return side === "blue" ? game.blueTeamId : game.redTeamId;
}

export function opponentOf(series: Series, teamId: string): string {
  return teamId === series.teamAId ? series.teamBId : series.teamAId;
}

export function picksBy(game: GameRecord, side: Side): DraftAction[] {
  return game.actions.filter((a) => a.type === "pick" && a.side === side && a.championId);
}

export function isDraftComplete(game: GameRecord): boolean {
  return game.actions.length >= DRAFT_LENGTH;
}

export function nextStep(game: GameRecord) {
  const i = game.actions.length;
  return i < DRAFT_LENGTH ? { index: i, ...DRAFT_ORDER[i]! } : null;
}

/**
 * Champions unavailable to `teamId` in game `gameNumber` because of Fearless rules.
 * hard: any champion picked by either team in an earlier game.
 * soft: only champions this team picked in an earlier game.
 */
export function fearlessLocks(series: Series, teamId: string, gameNumber: number): Set<string> {
  const locked = new Set<string>();
  if (series.fearless === "off") return locked;
  for (const g of series.games) {
    if (g.number >= gameNumber) continue;
    for (const a of g.actions) {
      if (a.type !== "pick" || !a.championId) continue;
      if (series.fearless === "hard" || sideTeam(g, a.side) === teamId) locked.add(a.championId);
    }
  }
  return locked;
}

/** Champions banned or picked so far inside one game. */
export function usedInGame(game: GameRecord): Set<string> {
  return new Set(game.actions.map((a) => a.championId).filter(Boolean));
}

export function isAvailable(series: Series, game: GameRecord, teamId: string, championId: string): boolean {
  if (usedInGame(game).has(championId)) return false;
  return !fearlessLocks(series, teamId, game.number).has(championId);
}

/** Roles a side has not filled yet in this game. */
export function openRoles(game: GameRecord, side: Side): Role[] {
  const filled = new Set(picksBy(game, side).map((a) => a.role).filter(Boolean) as Role[]);
  return ROLES.filter((r) => !filled.has(r));
}

export class DraftError extends Error {}

/** Validate and apply an action, returning a new game record. Throws DraftError if illegal. */
export function applyAction(
  series: Series,
  game: GameRecord,
  input: { championId: string; role?: Role },
): GameRecord {
  const step = nextStep(game);
  if (!step) throw new DraftError("Draft is already complete");
  const teamId = sideTeam(game, step.side);
  if (input.championId) {
    if (!isAvailable(series, game, teamId, input.championId)) {
      throw new DraftError(`${input.championId} is not available to this team`);
    }
  } else if (step.type === "pick") {
    throw new DraftError("A pick must name a champion");
  }
  let role: Role | undefined;
  if (step.type === "pick") {
    const open = openRoles(game, step.side);
    role = input.role ?? open[0];
    if (!role || !open.includes(role)) throw new DraftError(`Role ${input.role} is already filled`);
  }
  const action: DraftAction = { step: step.index, type: step.type, side: step.side, championId: input.championId, role };
  return { ...game, actions: [...game.actions, action] };
}

export function undoAction(game: GameRecord): GameRecord {
  return { ...game, actions: game.actions.slice(0, -1) };
}

/** Score in the series so far (completed games with a winner). */
export function seriesScore(series: Series): Record<string, number> {
  const score: Record<string, number> = { [series.teamAId]: 0, [series.teamBId]: 0 };
  for (const g of series.games) if (g.winnerTeamId) score[g.winnerTeamId] = (score[g.winnerTeamId] ?? 0) + 1;
  return score;
}

export function winsNeeded(series: Series) {
  return Math.floor(series.bestOf / 2) + 1;
}

export function isSeriesOver(series: Series): boolean {
  const s = seriesScore(series);
  const need = winsNeeded(series);
  return Object.values(s).some((v) => v >= need);
}

/** Convenience to create the next game. Loser of the previous game chooses side; we default them to blue. */
export function createNextGame(series: Series, blueTeamId?: string): GameRecord {
  const last = series.games[series.games.length - 1];
  let blue = blueTeamId;
  if (!blue) {
    if (last?.winnerTeamId) blue = opponentOf(series, last.winnerTeamId);
    else blue = series.teamAId;
  }
  const red = opponentOf(series, blue);
  return { number: series.games.length + 1, blueTeamId: blue, redTeamId: red, actions: [] };
}

export function findPlayer(team: Team, role: Role) {
  return team.players.find((p) => p.role === role);
}

/** Every champion this team may legally take at the current step (used when its pools are exhausted). */
export function legalChampions(series: Series, game: GameRecord, teamId: string, allChampionIds: string[]): string[] {
  const used = usedInGame(game);
  const locks = fearlessLocks(series, teamId, game.number);
  return allChampionIds.filter((c) => !used.has(c) && !locks.has(c));
}
