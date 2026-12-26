import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fitXObj, type Frame, type ObjectiveInstance } from "@burnline/engine";
import { buildApp } from "../src/app.js";
import { Store } from "../src/db.js";
import { GridClient } from "../src/grid.js";
import { SetupData } from "../src/setups.js";

// Test fixtures: hand-built frames written to a temporary directory, not match data.
const PIT: [number, number] = [9866, 4414];
function frame(t: number, blueNear: number, redNear: number): Frame {
  const pos: number[][] = [];
  for (let i = 0; i < 10; i++) pos.push((i < 5 ? i < blueNear : i - 5 < redNear) ? [9800, 4500] : [1500, 1500]);
  return { t, pos, alive: new Array(10).fill(1), nw: [10000, 10000] };
}
function inst(spawnAt: number, blueNear: number, redNear: number, taker: "blue" | "red"): ObjectiveInstance {
  return {
    kind: "dragon",
    npc: "oceanDrake",
    pit: PIT,
    spawnAt,
    takenAt: spawnAt + 30,
    taker,
    dragonsBefore: [0, 0],
    frames: [frame(spawnAt - 90, 0, 0), frame(spawnAt - 60, 0, 0), frame(spawnAt, blueNear, redNear), frame(spawnAt + 10, blueNear, redNear)],
  };
}

function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "burnline-setups-"));
  mkdirSync(path.join(dir, "series"));
  const objectives = [inst(300, 4, 1, "blue"), inst(600, 1, 4, "red"), inst(900, 3, 2, "blue")];
  const players = (p: string) => ["Top", "Jng", "Mid", "Bot", "Sup"].map((n, i) => ({ id: `${p}${i}`, name: `${p}${n}`, champion: "Ahri" }));
  const series = {
    seriesId: "100",
    event: "Test League",
    stage: "Groups",
    scheduled: "2025-05-01T00:00:00Z",
    games: [{ gameId: "g1", number: 1, patch: "15.9", blue: { teamId: "1", name: "Alpha", players: players("A") }, red: { teamId: "2", name: "Beta", players: players("B") }, winner: "blue", objectives, kills: [{ t: 305, killer: 0, victim: 7, x: 9800, y: 4500 }] }],
  };
  writeFileSync(path.join(dir, "series", "100.json"), JSON.stringify(series));
  const models = fitXObj(objectives.map((o) => ({ inst: o, date: "2025-05-01" })), "9999-01-01");
  const instances = objectives.map((o) => ({ seriesId: "100", gameId: "g1", gameNumber: 1, date: "2025-05-01", side: "blue", opponent: "Beta", kind: o.kind, npc: o.npc, spawnAt: o.spawnAt, takenAt: o.takenAt, taker: o.taker }));
  writeFileSync(
    path.join(dir, "setups.json"),
    JSON.stringify({ generatedAt: "now", source: "test", games: 1, spawns: 3, evaluation: models.evaluation, models: { pre: models.pre, setup: models.setup }, league: { team: "League", games: 1, kinds: [] }, teams: [{ id: "1", name: "Alpha", games: 1, events: ["Test League"], profile: { team: "Alpha", games: 1, kinds: [] }, findings: [], instances }] }),
  );
  return dir;
}

async function appWith(setups?: SetupData) {
  const store = new Store(":memory:");
  return buildApp({ store, catalog: { version: "t", source: "cache", fetchedAt: "", champions: [] }, grid: new GridClient("", "", ""), ai: { enabled: false, model: "x" }, setups });
}

describe("objective setups API", () => {
  it("explains how to build the data when it is missing", async () => {
    const app = await appWith(new SetupData(mkdtempSync(path.join(tmpdir(), "burnline-empty-"))));
    const st = await app.inject({ method: "GET", url: "/api/setups/status" });
    expect(st.json().available).toBe(false);
    expect(st.json().howTo.join(" ")).toContain("stl-hackathon-2026-grid-starter");
    expect((await app.inject({ method: "GET", url: "/api/setups/teams" })).statusCode).toBe(503);
  });

  it("serves teams, instance replays and formations", async () => {
    const app = await appWith(new SetupData(fixture()));
    expect((await app.inject({ method: "GET", url: "/api/setups/status" })).json().available).toBe(true);
    expect((await app.inject({ method: "GET", url: "/api/setups/teams" })).json()).toEqual([{ id: "1", name: "Alpha", games: 1, events: ["Test League"] }]);

    const r = await app.inject({ method: "GET", url: "/api/setups/teams/1/instances/0" });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.frames.length).toBe(4);
    expect(body.kills).toHaveLength(1);
    expect(body.value.blue.xSetup).toBeGreaterThan(0);
    expect(body.value.blue.xSetup + body.value.red.xSetup).toBeCloseTo(1, 1);

    const f = (await app.inject({ method: "GET", url: "/api/setups/teams/1/formation?kind=dragon&moment=spawn" })).json();
    expect(f.instances).toBe(3);
    expect(f.points).toHaveLength(15);
    expect(f.points.filter((p: { committed: boolean }) => p.committed)).toHaveLength(4 + 1 + 3);
  });

  it("rejects bad input", async () => {
    const app = await appWith(new SetupData(fixture()));
    expect((await app.inject({ method: "GET", url: "/api/setups/teams/1/instances/99" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/setups/teams/1/instances/-1" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/setups/teams/1/formation?kind=nashor" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/setups/teams/nope" })).statusCode).toBe(404);
  });
});
