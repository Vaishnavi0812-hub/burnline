import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES, type ProGame } from "@burnline/engine";
import { buildApp } from "../src/app.js";
import { Store } from "../src/db.js";
import { ProData } from "../src/pro.js";
import type { ChampionCatalog } from "../src/ddragon.js";

// Hand-built fixture games for two invented teams, written to a temp dir. Not match data.
const CHAMPS = Array.from({ length: 60 }, (_, i) => `Champ${i}`);
const catalog: ChampionCatalog = {
  version: "test",
  source: "cache",
  fetchedAt: "",
  champions: CHAMPS.slice(0, 45).map((id, i) => ({ id, key: String(i), name: id, tags: [], image: `${id}.png` })),
};

function games(): ProGame[] {
  const out: ProGame[] = [];
  for (let n = 1; n <= 5; n++) {
    const base = (n - 1) * 10; // Fearless: no champion repeats inside the series
    const side = (team: string, off: number, tag: string) => ({
      team,
      picks: ROLES.map((role, i) => ({ championId: CHAMPS[base + off + i]!, role, player: `${tag}${i}` })),
      bans: [],
    });
    out.push({
      id: `M1_${n}`,
      matchId: "M1",
      date: `2026-03-0${n} 18:00:00`,
      patch: "26.5",
      league: "Test League",
      tournament: "Test Cup",
      game: n,
      blue: side(n % 2 ? "Sky Owls" : "Rock Crabs", 0, n % 2 ? "o" : "c"),
      red: side(n % 2 ? "Rock Crabs" : "Sky Owls", 5, n % 2 ? "c" : "o"),
      winner: n === 5 ? "red" : "blue",
      order: null,
    });
  }
  return out;
}

async function app() {
  const dir = mkdtempSync(path.join(tmpdir(), "burnline-pro-"));
  writeFileSync(path.join(dir, "games.json"), JSON.stringify(games()));
  return buildApp({ store: new Store(":memory:"), catalog, ai: { enabled: false, model: "x" }, pro: new ProData(dir) });
}

describe("pro data API", () => {
  it("reports status in health and lists teams", async () => {
    const a = await app();
    expect((await a.inject({ url: "/api/health" })).json().pro).toEqual({ available: true, games: 5 });
    const teams = (await a.inject({ url: "/api/pro/teams?q=owl" })).json();
    expect(teams.map((t: { name: string }) => t.name)).toEqual(["Sky Owls"]);
  });

  it("imports a real-data team and drops champions the catalog lacks", async () => {
    const a = await app();
    const r = await a.inject({ method: "POST", url: "/api/pro/import", payload: { name: "Sky Owls" } });
    expect(r.statusCode).toBe(201);
    const body = r.json();
    expect(body.team.source).toBe("leaguepedia");
    expect(body.team.players.map((p: { handle: string }) => p.handle)).toEqual(["o0", "o1", "o2", "o3", "o4"]);
    expect(body.dropped).toEqual([]);
    expect((await a.inject({ method: "POST", url: "/api/pro/import", payload: { name: "Sky Owls" } })).json().updated).toBe(true);
    // Rock Crabs played Champ45–Champ49 in game 5, which this catalog doesn't know.
    const crabs = (await a.inject({ method: "POST", url: "/api/pro/import", payload: { name: "Rock Crabs" } })).json();
    expect(crabs.dropped).toEqual(["Champ45", "Champ46", "Champ47", "Champ48", "Champ49"]);
    expect((await a.inject({ method: "POST", url: "/api/pro/import", payload: { name: "Nobody" } })).statusCode).toBe(404);
  });

  it("serves a full-length Fearless series for the burn ledger", async () => {
    const a = await app();
    const l = (await a.inject({ url: "/api/pro/ledger?team=crabs" })).json();
    expect(l.games).toHaveLength(5);
    expect(l.distinctChampions).toBe(50);
    expect(l.games[0].picks).toHaveLength(10);
    expect(l.attribution).toMatch(/CC BY-SA/);
  });

  it("forecasts the acting team's next action with the learned model", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "burnline-pro-"));
    writeFileSync(path.join(dir, "games.json"), JSON.stringify(games()));
    const model = { features: ["ownComfort", "presence"], weights: [2, 1] };
    writeFileSync(path.join(dir, "draft-model.json"), JSON.stringify({ model: { pick: model, ban: model }, results: { ban: { "Burnline model": { all: { hit1: 0.1, hit5: 0.4, hit10: 0.6 } } } }, testGames: 9 }));
    const a = await buildApp({ store: new Store(":memory:"), catalog, ai: { enabled: false, model: "x" }, pro: new ProData(dir) });
    const owls = (await a.inject({ method: "POST", url: "/api/pro/import", payload: { name: "Sky Owls" } })).json().team;
    const crabs = (await a.inject({ method: "POST", url: "/api/pro/import", payload: { name: "Rock Crabs" } })).json().team;
    const s = (await a.inject({ method: "POST", url: "/api/series", payload: { name: "t", teamAId: owls.id, teamBId: crabs.id, bestOf: 3, fearless: "hard" } })).json();
    expect((await a.inject({ url: `/api/series/${s.id}/forecast` })).statusCode).toBe(409);
    await a.inject({ method: "POST", url: `/api/series/${s.id}/games`, payload: { blueTeamId: owls.id } });
    const f = (await a.inject({ url: `/api/series/${s.id}/forecast` })).json();
    expect(f.type).toBe("ban");
    expect(f.teamId).toBe(owls.id);
    expect(f.coverage).toEqual({ actingPlayersInProData: 5, opponentPlayersInProData: 5, teamInProData: true });
    expect(f.backtest).toEqual({ testGames: 9, hit1: 0.1, hit5: 0.4, hit10: 0.6 });
    const total = f.predictions.reduce((x: number, y: { p: number }) => x + y.p, 0);
    expect(total).toBeLessThanOrEqual(1.000001);
    expect(f.predictions[0].p).toBeGreaterThanOrEqual(f.predictions[1].p);
  });

  it("returns 503 when the data is missing", async () => {
    const a = await buildApp({ store: new Store(":memory:"), catalog, ai: { enabled: false, model: "x" } });
    expect((await a.inject({ url: "/api/pro/ledger" })).statusCode).toBe(503);
  });
});
