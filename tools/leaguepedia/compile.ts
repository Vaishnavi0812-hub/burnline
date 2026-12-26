/**
 * Compile raw Leaguepedia rows into Burnline's pro dataset (data/pro/games.json + meta.json).
 * Champion names are resolved to Data Dragon ids using the server's champion cache.
 * Data: Leaguepedia, CC BY-SA 3.0 — the compiled dataset is redistributed under the same license.
 */
import fs from "node:fs";
import path from "node:path";
import type { ProGame, ProDatasetMeta } from "../../packages/engine/src/pro.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
const RAW = path.join(ROOT, "data/raw/leaguepedia");
const OUT = path.join(ROOT, "data/pro");

type Row = Record<string, string>;
const read = (f: string): Row[] => JSON.parse(fs.readFileSync(path.join(RAW, f), "utf8"));

const champs: Array<{ id: string; name: string }> = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cache/champions.json"), "utf8")).champions;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const champMap = new Map<string, string>();
for (const c of champs) {
  champMap.set(norm(c.id), c.id);
  champMap.set(norm(c.name), c.id);
}
const unresolved = new Map<string, number>();
function champ(name: string | undefined): string | null {
  if (!name || name === "None" || name === "Loss of Ban") return null;
  const id = champMap.get(norm(name));
  if (!id) unresolved.set(name, (unresolved.get(name) ?? 0) + 1);
  return id ?? null;
}
const ROLE_ORDER = ["TOP", "JUNGLE", "MID", "BOT", "SUPPORT"] as const;
const handle = (link: string) => link.replace(/\s*\(.*\)\s*$/, "").trim();
const list = (s?: string) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : []);

// Standard tournament order expressed with PicksAndBansS7 field names
const ORDER: Array<[type: "b" | "p", side: "b" | "r", field: string]> = [
  ["b", "b", "Team1Ban1"], ["b", "r", "Team2Ban1"], ["b", "b", "Team1Ban2"], ["b", "r", "Team2Ban2"], ["b", "b", "Team1Ban3"], ["b", "r", "Team2Ban3"],
  ["p", "b", "Team1Pick1"], ["p", "r", "Team2Pick1"], ["p", "r", "Team2Pick2"], ["p", "b", "Team1Pick2"], ["p", "b", "Team1Pick3"], ["p", "r", "Team2Pick3"],
  ["b", "r", "Team2Ban4"], ["b", "b", "Team1Ban4"], ["b", "r", "Team2Ban5"], ["b", "b", "Team1Ban5"],
  ["p", "r", "Team2Pick4"], ["p", "b", "Team1Pick4"], ["p", "b", "Team1Pick5"], ["p", "r", "Team2Pick5"],
];

function main() {
  const games = read("games.json");
  const drafts = new Map(read("drafts.json").map((d) => [d.GameId, d]));

  const seen = new Set<string>();
  const out: ProGame[] = [];
  let withOrder = 0;
  for (const g of games) {
    if (!g.GameId || seen.has(g.GameId) || !g.WinTeam) continue;
    seen.add(g.GameId);
    const d = drafts.get(g.GameId);
    // Both lists are role-ordered (Top, Jungle, Mid, Bot, Support)
    const side = (players?: string, picks?: string) => {
      const pl = list(players);
      const pk = list(picks);
      if (pl.length !== 5 || pk.length !== 5) return [];
      return ROLE_ORDER.map((role, i) => ({ championId: champ(pk[i]) ?? "", role, player: handle(pl[i]!) })).filter((p) => p.championId);
    };
    const blue = { team: g.Team1!, picks: side(g.Team1Players, d?.Team1PicksByRoleOrder || g.Team1Picks), bans: list(g.Team1Bans).map(champ).filter(Boolean) as string[] };
    const red = { team: g.Team2!, picks: side(g.Team2Players, d?.Team2PicksByRoleOrder || g.Team2Picks), bans: list(g.Team2Bans).map(champ).filter(Boolean) as string[] };
    if (blue.picks.length !== 5 || red.picks.length !== 5) continue; // incomplete scoreboard
    let order: ProGame["order"] = null;
    if (d) {
      const seq = ORDER.map(([type, s, f]) => ({ type, side: s, championId: champ(d[f]) ?? "" }));
      const pickCount = seq.filter((a) => a.type === "p" && a.championId).length;
      if (pickCount === 10) {
        order = seq;
        withOrder++;
      }
    }
    out.push({
      id: g.GameId,
      matchId: g.MatchId ?? g.GameId,
      date: g.Date ?? "",
      patch: g.Patch ?? "",
      league: g.League ?? "",
      tournament: g.Tournament ?? "",
      game: Number(g.N ?? 1),
      blue,
      red,
      winner: g.WinTeam === g.Team1 ? "blue" : "red",
      order,
    });
  }
  out.sort((a, b) => a.date.localeCompare(b.date));

  // Fearless detection from the data: a multi-game series with no repeated pick across games.
  const series = new Map<string, ProGame[]>();
  for (const g of out) series.set(g.matchId, [...(series.get(g.matchId) ?? []), g]);
  let multi = 0;
  let fearlessLike = 0;
  for (const gs of series.values()) {
    if (gs.length < 2) continue;
    multi++;
    const picks = gs.flatMap((g) => [...g.blue.picks, ...g.red.picks].map((p) => p.championId));
    if (new Set(picks).size === picks.length) fearlessLike++;
  }

  const meta: ProDatasetMeta = {
    source: "Leaguepedia (lol.fandom.com) Cargo API",
    license: "CC BY-SA 3.0 — https://creativecommons.org/licenses/by-sa/3.0/",
    attribution: "Pro match data © Leaguepedia contributors, used under CC BY-SA 3.0. Compiled by Burnline; this dataset is shared under the same license.",
    compiledAt: new Date().toISOString(),
    games: out.length,
    gamesWithDraftOrder: withOrder,
    series: series.size,
    multiGameSeries: multi,
    multiGameSeriesWithNoRepeatedPick: fearlessLike,
    dateRange: [out[0]?.date ?? "", out[out.length - 1]?.date ?? ""],
    leagues: [...new Set(out.map((g) => g.league))].sort(),
    unresolvedChampions: Object.fromEntries(unresolved),
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "games.json"), JSON.stringify(out));
  fs.writeFileSync(path.join(OUT, "meta.json"), JSON.stringify(meta, null, 2));
  fs.writeFileSync(
    path.join(OUT, "LICENSE.md"),
    `# Pro match dataset\n\n${meta.attribution}\n\nLicense: ${meta.license}\n\nSource: ${meta.source}. Leaguepedia is a third-party community wiki; data may contain errors or omissions.\n`,
  );
  console.log(JSON.stringify({ ...meta, leagues: meta.leagues.length }, null, 2));
}

main();
