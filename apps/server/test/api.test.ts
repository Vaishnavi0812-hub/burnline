import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { DEMO_TEAMS, type Series } from "@burnline/engine";
import { buildApp, parseCsvPools } from "../src/app.js";
import { Store } from "../src/db.js";
import { GridClient, aggregateTeam, suggestTier, type GridSeriesState } from "../src/grid.js";
import { makeChampionResolver, type ChampionCatalog } from "../src/ddragon.js";
import { buildPacket, templateBrief } from "../src/brief.js";

const ids = [...new Set(DEMO_TEAMS.flatMap((t) => t.players.flatMap((p) => p.pool.map((e) => e.championId)))), "Zed", "Lux", "Garen", "Annie", "Ryze", "Malphite"];
const catalog: ChampionCatalog = {
  version: "test",
  source: "cache",
  fetchedAt: "",
  champions: ids.map((id, i) => ({ id, key: String(i), name: id === "Kaisa" ? "Kai'Sa" : id === "MonkeyKing" ? "Wukong" : id, tags: [], image: `${id}.png` })),
};

let app: FastifyInstance;
let store: Store;

beforeEach(async () => {
  store = new Store(":memory:");
  store.seedIfEmpty();
  app = await buildApp({ store, catalog, grid: new GridClient("", "", ""), ai: { enabled: false, model: "x" } });
});

async function call(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) {
  const r = await app.inject({ method, url, payload: payload as object });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}

describe("API", () => {
  it("health reports data sources honestly", async () => {
    const r = await call("GET", "/api/health");
    expect(r.status).toBe(200);
    expect(r.body.grid).toEqual({ configured: false, verified: false });
    expect(r.body.ai.available).toBe(false);
  });

  it("runs a full draft through the API, enforces fearless locks across games", async () => {
    const created = await call("POST", "/api/series/demo-series/games", {});
    expect(created.status).toBe(200);
    let s: Series = created.body;
    // 6 bans, then picks
    for (let i = 0; i < 6; i++) s = (await call("POST", "/api/series/demo-series/games/1/actions", { championId: "" })).body;
    const pick = await call("POST", "/api/series/demo-series/games/1/actions", { championId: "Azir", role: "MID" });
    expect(pick.status).toBe(200);
    // illegal: Azir already picked
    const dup = await call("POST", "/api/series/demo-series/games/1/actions", { championId: "Azir", role: "MID" });
    expect(dup.status).toBe(409);
    // winner before draft completes is rejected
    expect((await call("POST", "/api/series/demo-series/games/1/winner", { teamId: "demo-nimbus" })).status).toBe(409);
    // finish draft with recommendations from the API
    for (let i = 0; i < 13; i++) {
      const rec = await call("POST", "/api/series/demo-series/recommend", {});
      expect(rec.status).toBe(200);
      const top = rec.body.recommendations[0];
      const r = await call("POST", "/api/series/demo-series/games/1/actions", { championId: top?.championId ?? "", role: top?.role });
      expect(r.status).toBe(200);
    }
    expect((await call("POST", "/api/series/demo-series/games/1/winner", { teamId: "demo-basalt" })).status).toBe(200);
    s = (await call("POST", "/api/series/demo-series/games", {})).body;
    expect(s.games).toHaveLength(2);
    expect(s.games[1]!.blueTeamId).toBe("demo-nimbus"); // loser gets blue by default
    for (let i = 0; i < 6; i++) await call("POST", "/api/series/demo-series/games/2/actions", { championId: "" });
    const locked = await call("POST", "/api/series/demo-series/games/2/actions", { championId: "Azir", role: "MID" });
    expect(locked.status).toBe(409);
    // undo works
    const undo = await call("POST", "/api/series/demo-series/games/2/undo");
    expect(undo.body.games[1].actions).toHaveLength(5);
  });

  it("validates team input and champion ids", async () => {
    const bad = await call("POST", "/api/teams", { name: "X", tag: "X", players: [] });
    expect(bad.status).toBe(400);
    const players = DEMO_TEAMS[0]!.players.map((p) => ({ handle: p.handle, role: p.role, pool: [{ championId: "NotAChamp", tier: "S" }] }));
    const unknown = await call("POST", "/api/teams", { name: "X", tag: "X", players });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain("NotAChamp");
    const ok = await call("POST", "/api/teams", { name: "X", tag: "X", players: players.map((p) => ({ ...p, pool: [{ championId: "Zed", tier: "A" }] })) });
    expect(ok.status).toBe(201);
    expect(ok.body.players[0].pool[0].source).toBe("manual");
  });

  it("refuses to delete a team in use", async () => {
    expect((await call("DELETE", "/api/teams/demo-nimbus")).status).toBe(409);
  });

  it("imports CSV pools with friendly champion names", async () => {
    const r = await call("POST", "/api/teams/demo-nimbus/import-csv", { csv: "role,handle,champion,tier,games,wins\nmid,Vesper,Kai'Sa,A,10,7\nmid,Vesper,Nope,S\n" });
    expect(r.status).toBe(200);
    expect(r.body.imported).toBe(1);
    expect(r.body.errors[0]).toContain("Nope");
    const mid = r.body.team.players.find((p: { role: string }) => p.role === "MID");
    expect(mid.pool.find((e: { championId: string }) => e.championId === "Kaisa")).toMatchObject({ tier: "A", games: 10, wins: 7, source: "csv" });
  });

  it("simulates and scouts", async () => {
    const sim = await call("POST", "/api/series/demo-series/simulate", { iterations: 40 });
    expect(sim.status).toBe(200);
    expect(sim.body.teamAWinRate).toBeGreaterThanOrEqual(0);
    expect(sim.body.players).toHaveLength(10);
    const sc = await call("GET", "/api/series/demo-series/scout?team=demo-basalt");
    expect(sc.status).toBe(200);
    expect(sc.body.dataSources).toEqual({ demo: expect.any(Number) });
  });

  it("produces a deterministic brief when AI is disabled and stores it", async () => {
    const r = await call("POST", "/api/series/demo-series/brief", { withSimulation: false });
    expect(r.status).toBe(200);
    expect(r.body.generator).toBe("template");
    expect(r.body.content.caution).toMatch(/fictional/i);
    expect((await call("GET", "/api/series/demo-series/brief")).body.generator).toBe("template");
  });

  it("GRID endpoints fail clearly without a key", async () => {
    const r = await call("GET", "/api/grid/teams?q=cloud");
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("GRID_API_KEY");
  });

  it("returns 404s for unknown resources", async () => {
    expect((await call("GET", "/api/series/nope")).status).toBe(404);
    expect((await call("GET", "/api/teams/nope")).status).toBe(404);
    expect((await call("GET", "/api/nothing")).status).toBe(404);
  });
});

describe("GRID adapter (mocked responses)", () => {
  const resolve = makeChampionResolver(catalog.champions);
  const state: GridSeriesState = {
    id: "s1",
    finished: true,
    games: [1, 2, 3].map((n) => ({
      sequenceNumber: n,
      finished: true,
      draftActions: [{ sequenceNumber: 1, type: "ban", drafter: { id: "T1", type: "team" }, draftable: { id: "x", type: "character", name: "Wukong" } }],
      teams: [
        { id: "T1", name: "Team One", won: n !== 2, players: [{ id: "p1", name: "Mid1", character: { id: "c", name: n === 3 ? "Azir" : "Kai'Sa" } }] },
        { id: "T2", name: "Team Two", won: n === 2, players: [{ id: "p2", name: "Other", character: { id: "c", name: "Zed" } }] },
      ],
    })),
  };

  it("aggregates per-player champion records and bans", () => {
    const agg = aggregateTeam("T1", [state], resolve);
    expect(agg.teamName).toBe("Team One");
    expect(agg.gamesCounted).toBe(3);
    expect(agg.players[0]!.champions[0]).toMatchObject({ championId: "Kaisa", games: 2, wins: 1 });
    expect(agg.topBans[0]).toEqual({ championId: "MonkeyKing", count: 3 });
  });

  it("client sends x-api-key and surfaces GraphQL errors", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify({ errors: [{ message: "Cannot query field" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = new GridClient("k", "https://central", "https://state", fake);
    await expect(c.searchTeams("Cloud9")).rejects.toThrow("Cannot query field");
    expect(calls[0]!.headers["x-api-key"]).toBe("k");
  });

  it("suggests tiers from records", () => {
    expect(suggestTier(8, 6)).toBe("S");
    expect(suggestTier(4, 1)).toBe("A");
    expect(suggestTier(1, 1)).toBe("C");
  });
});

describe("parsers and briefs", () => {
  it("CSV parser skips comments and header", () => {
    const { rows, errors } = parseCsvPools("# pools\nrole,handle,champion,tier\nTOP,Halo,Gnar,S", makeChampionResolver(catalog.champions));
    expect(rows).toHaveLength(1);
    expect(errors).toHaveLength(0);
  });

  it("template brief is grounded in packet content", () => {
    const s = store.getSeries("demo-series")!;
    const packet = buildPacket(s, DEMO_TEAMS, catalog.champions, { denyNow: 0.5, denyFuture: 0.7, futureCost: 1, winProbability: 0.5 });
    const b = templateBrief(packet);
    expect(b.priorities.length).toBeGreaterThan(0);
    expect(b.banPlan.length).toBeGreaterThan(0);
    const names = new Set(catalog.champions.map((c) => c.name));
    for (const ban of b.banPlan) expect(names.has(ban.champion)).toBe(true);
  });
});
