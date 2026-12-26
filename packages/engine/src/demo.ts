import type { PoolEntry, Role, Team, Tier } from "./types.js";

/**
 * FICTIONAL demonstration rosters. These players and pools are invented for the demo and
 * do not describe any real professional player. Every entry is tagged source: "demo".
 */
function pool(spec: string): PoolEntry[] {
  // "Azir:S Orianna:A ..." -> entries
  return spec
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [championId, tier] = tok.split(":") as [string, Tier];
      return { championId, tier, source: "demo" as const };
    });
}

function player(teamId: string, handle: string, role: Role, spec: string) {
  return { id: `${teamId}-${role.toLowerCase()}`, handle, role, pool: pool(spec) };
}

export const DEMO_TEAM_NIMBUS: Team = {
  id: "demo-nimbus",
  name: "Team Nimbus",
  tag: "NMB",
  source: "demo",
  notes: "Fictional demo roster. Replace with your own roster or import from GRID.",
  players: [
    player("demo-nimbus", "Halo", "TOP", "KSante:S Rumble:S Gnar:A Renekton:A Jax:B Aatrox:B Ornn:C Sion:C"),
    player("demo-nimbus", "Drift", "JUNGLE", "Vi:S XinZhao:A Sejuani:A Maokai:A Skarner:B MonkeyKing:B LeeSin:C"),
    player("demo-nimbus", "Vesper", "MID", "Azir:S Taliyah:S Orianna:A Sylas:A Hwei:B Corki:B Viktor:C"),
    player("demo-nimbus", "Aurora", "BOT", "Kaisa:S Varus:A Xayah:A Ezreal:A Jinx:B Ashe:B Corki:C"),
    player("demo-nimbus", "Keel", "SUPPORT", "Rakan:S Rell:A Nautilus:A Alistar:B Braum:B Renata:C Leona:C"),
  ],
};

export const DEMO_TEAM_BASALT: Team = {
  id: "demo-basalt",
  name: "Basalt Gaming",
  tag: "BSG",
  source: "demo",
  notes: "Fictional demo opponent.",
  players: [
    player("demo-basalt", "Granite", "TOP", "Rumble:S Gnar:S KSante:A Aatrox:A Jayce:B Camille:C"),
    player("demo-basalt", "Quarry", "JUNGLE", "Vi:A MonkeyKing:S Nidalee:A Viego:A JarvanIV:B Poppy:C"),
    player("demo-basalt", "Flint", "MID", "Azir:A Yone:S Akali:A Ahri:A Syndra:B Tristana:C"),
    player("demo-basalt", "Ember", "BOT", "Kaisa:A Zeri:S Kalista:A Aphelios:A Varus:B Sivir:C"),
    player("demo-basalt", "Shale", "SUPPORT", "Rell:S Nautilus:A Thresh:A Lulu:B Milio:B Poppy:C"),
  ],
};

export const DEMO_TEAMS = [DEMO_TEAM_NIMBUS, DEMO_TEAM_BASALT];
