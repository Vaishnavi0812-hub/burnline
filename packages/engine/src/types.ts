export const ROLES = ["TOP", "JUNGLE", "MID", "BOT", "SUPPORT"] as const;
export type Role = (typeof ROLES)[number];
export type Side = "blue" | "red";
export type Tier = "S" | "A" | "B" | "C";

/** Where a piece of data came from. Shown in the UI so synthetic data is never mistaken for real data. */
export type DataSource = "manual" | "grid" | "demo" | "csv" | "leaguepedia";

export interface PoolEntry {
  championId: string;
  /** Coach-assessed comfort tier. */
  tier: Tier;
  /** Optional observed record (e.g. from GRID). */
  games?: number;
  wins?: number;
  source: DataSource;
}

export interface Player {
  id: string;
  handle: string;
  role: Role;
  pool: PoolEntry[];
}

export interface Team {
  id: string;
  name: string;
  tag: string;
  source: DataSource;
  players: Player[];
  notes?: string;
}

export type FearlessMode = "hard" | "soft" | "off";

export interface DraftAction {
  /** 0..19 index into DRAFT_ORDER */
  step: number;
  type: "ban" | "pick";
  side: Side;
  /** "" means the team skipped / lost the ban. */
  championId: string;
  /** For picks: the role this champion is assigned to. */
  role?: Role;
}

export interface GameRecord {
  /** 1-based game number in the series */
  number: number;
  blueTeamId: string;
  redTeamId: string;
  actions: DraftAction[];
  winnerTeamId?: string;
}

export interface Series {
  id: string;
  name: string;
  /** "Our" team: recommendations are computed from this perspective by default. */
  teamAId: string;
  teamBId: string;
  bestOf: 1 | 3 | 5;
  fearless: FearlessMode;
  games: GameRecord[];
  createdAt: string;
}

export interface Champion {
  id: string; // Data Dragon id, e.g. "MonkeyKing"
  key: string; // numeric key as string
  name: string; // display name, e.g. "Wukong"
  tags: string[];
  image: string; // file name for the square icon
}

export interface EngineWeights {
  /** Weight of denying the opponent a champion in the current game. */
  denyNow: number;
  /** Weight of denying the opponent a champion for the rest of the series (hard Fearless only). */
  denyFuture: number;
  /** Weight of the cost to our own future pools. */
  futureCost: number;
  /** Estimated probability that our team wins any single game (drives how likely later games are). */
  winProbability: number;
}

export const DEFAULT_WEIGHTS: EngineWeights = {
  denyNow: 0.5,
  denyFuture: 0.7,
  futureCost: 1,
  winProbability: 0.5,
};
