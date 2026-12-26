import { describe, expect, it } from "vitest";
import {
  applyAction,
  buildContext,
  createNextGame,
  DEFAULT_WEIGHTS,
  DEMO_TEAM_BASALT,
  DEMO_TEAM_NIMBUS,
  DEMO_TEAMS,
  DRAFT_ORDER,
  DraftError,
  fearlessLocks,
  futureGameWeights,
  futureValue,
  openRoles,
  proficiency,
  recommend,
  removalLoss,
  scoutTeam,
  simulateSeries,
  type GameRecord,
  type Series,
} from "../src/index.js";

function newSeries(fearless: Series["fearless"] = "hard", bestOf: Series["bestOf"] = 5): Series {
  return { id: "s1", name: "test", teamAId: DEMO_TEAM_NIMBUS.id, teamBId: DEMO_TEAM_BASALT.id, bestOf, fearless, games: [], createdAt: "" };
}

/** Play a full draft by always taking the top recommendation for the acting team. */
function autoDraft(series: Series, game: GameRecord): GameRecord {
  let g = game;
  while (g.actions.length < 20) {
    const ctx = buildContext(series, g, DEMO_TEAMS, DEFAULT_WEIGHTS);
    const top = recommend(ctx, 1)[0];
    g = applyAction(series, g, { championId: top?.championId ?? "", role: top?.role });
  }
  return g;
}

describe("draft order", () => {
  it("has the standard 20-step tournament shape", () => {
    expect(DRAFT_ORDER).toHaveLength(20);
    expect(DRAFT_ORDER.filter((s) => s.type === "ban")).toHaveLength(10);
    expect(DRAFT_ORDER.filter((s) => s.type === "pick" && s.side === "blue")).toHaveLength(5);
    expect(DRAFT_ORDER.filter((s) => s.type === "pick" && s.side === "red")).toHaveLength(5);
    // pick phase 1 is B R R B B R
    expect(DRAFT_ORDER.slice(6, 12).map((s) => s.side[0]).join("")).toBe("brrbbr");
    // pick phase 2 is R B B R
    expect(DRAFT_ORDER.slice(16, 20).map((s) => s.side[0]).join("")).toBe("rbbr");
  });
});

describe("fearless rules", () => {
  it("hard fearless locks every previous pick for both teams, bans do not lock", () => {
    const s = newSeries("hard");
    let g1 = createNextGame(s);
    g1 = applyAction(s, g1, { championId: "Zed" }); // ban
    s.games.push(g1);
    for (let i = 1; i < 6; i++) g1 = applyAction(s, g1, { championId: "" });
    g1 = applyAction(s, g1, { championId: "Azir", role: "MID" });
    s.games[0] = { ...g1, winnerTeamId: s.teamAId };
    expect(fearlessLocks(s, s.teamAId, 2).has("Azir")).toBe(true);
    expect(fearlessLocks(s, s.teamBId, 2).has("Azir")).toBe(true);
    expect(fearlessLocks(s, s.teamBId, 2).has("Zed")).toBe(false);
  });

  it("soft fearless only locks a team's own picks", () => {
    const s = newSeries("soft");
    let g1 = createNextGame(s);
    s.games.push(g1);
    for (let i = 0; i < 6; i++) g1 = applyAction(s, g1, { championId: "" });
    g1 = applyAction(s, g1, { championId: "Azir", role: "MID" }); // blue = team A
    s.games[0] = { ...g1, winnerTeamId: s.teamBId };
    expect(fearlessLocks(s, s.teamAId, 2).has("Azir")).toBe(true);
    expect(fearlessLocks(s, s.teamBId, 2).has("Azir")).toBe(false);
  });

  it("rejects an illegal pick and a duplicate role", () => {
    const s = newSeries("hard");
    let g = createNextGame(s);
    s.games.push(g);
    g = applyAction(s, g, { championId: "Azir" }); // banned
    for (let i = 1; i < 6; i++) g = applyAction(s, g, { championId: "" });
    expect(() => applyAction(s, g, { championId: "Azir", role: "MID" })).toThrow(DraftError);
    g = applyAction(s, g, { championId: "Orianna", role: "MID" });
    g = applyAction(s, g, { championId: "Yone", role: "MID" }); // red
    g = applyAction(s, g, { championId: "Gnar", role: "TOP" }); // red
    expect(() => applyAction(s, g, { championId: "Taliyah", role: "MID" })).toThrow(DraftError);
    expect(openRoles(g, "blue")).not.toContain("MID");
  });
});

describe("value model", () => {
  it("proficiency follows tier and shrinks small samples toward the tier", () => {
    expect(proficiency({ championId: "x", tier: "S", source: "manual" })).toBe(1);
    expect(proficiency({ championId: "x", tier: "B", source: "manual" })).toBeCloseTo(0.6);
    const tiny = proficiency({ championId: "x", tier: "A", games: 1, wins: 1, source: "grid" });
    const big = proficiency({ championId: "x", tier: "A", games: 40, wins: 32, source: "grid" });
    expect(tiny).toBeGreaterThan(0.8);
    expect(big).toBeGreaterThan(tiny);
  });

  it("future game weights match Bo5 probabilities at 50%", () => {
    const s = newSeries("hard", 5);
    // drafting game 1: games 2,3 certain; game 4 = 0.75; game 5 = 0.375
    const w = futureGameWeights(s, 0.5);
    expect(w.map((x) => +x.toFixed(3))).toEqual([1, 1, 0.75, 0.375]);
  });

  it("removalLoss equals the change in futureValue", () => {
    const vals = [1, 0.8, 0.8, 0.6, 0.4];
    const w = [1, 0.75, 0.375];
    for (let i = 0; i < vals.length; i++) {
      const without = vals.filter((_, j) => j !== i);
      expect(removalLoss(vals, i, w)).toBeCloseTo(futureValue(vals, w) - futureValue(without, w), 10);
    }
  });
});

describe("recommendations", () => {
  it("first ban targets an opponent comfort pick and never recommends unavailable champions", () => {
    const s = newSeries("hard");
    const g = createNextGame(s);
    s.games.push(g);
    const recs = recommend(buildContext(s, g, DEMO_TEAMS, DEFAULT_WEIGHTS));
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((r) => r.type === "ban")).toBe(true);
    const basaltChamps = new Set(DEMO_TEAM_BASALT.players.flatMap((p) => p.pool.map((e) => e.championId)));
    expect(basaltChamps.has(recs[0]!.championId)).toBe(true);
  });

  it("future cost of a pick shrinks to zero in the final possible game", () => {
    const s = newSeries("hard", 1);
    const g = createNextGame(s);
    s.games.push(g);
    let gg = g;
    for (let i = 0; i < 6; i++) gg = applyAction(s, gg, { championId: "" });
    const recs = recommend(buildContext(s, gg, DEMO_TEAMS, DEFAULT_WEIGHTS));
    expect(recs.every((r) => r.components.futureCost === 0 && r.components.denyFuture === 0)).toBe(true);
  });

  it("a full auto-drafted game is legal and assigns all five roles per side", () => {
    const s = newSeries("hard");
    s.games.push(createNextGame(s));
    const g = autoDraft(s, s.games[0]!);
    expect(openRoles(g, "blue")).toEqual([]);
    expect(openRoles(g, "red")).toEqual([]);
    const picks = g.actions.filter((a) => a.type === "pick").map((a) => a.championId);
    expect(new Set(picks).size).toBe(10);
  });
});

describe("simulation", () => {
  const ids = [...new Set(DEMO_TEAMS.flatMap((t) => t.players.flatMap((p) => p.pool.map((e) => e.championId)))), "Zed", "Lux", "Garen", "Annie", "Ryze", "Malphite", "Leona", "Janna"];

  it("is deterministic for a seed and produces coherent probabilities", () => {
    const s = newSeries("hard");
    const a = simulateSeries(s, DEMO_TEAMS, DEFAULT_WEIGHTS, ids, { iterations: 60, seed: 3 });
    const b = simulateSeries(s, DEMO_TEAMS, DEFAULT_WEIGHTS, ids, { iterations: 60, seed: 3 });
    expect(a.teamAWinRate).toBe(b.teamAWinRate);
    expect(a.gamePlayed[1]).toBe(1);
    expect(a.gamePlayed[3]).toBe(1);
    expect(a.gamePlayed[5] ?? 0).toBeLessThanOrEqual(a.gamePlayed[4] ?? 0);
    for (const r of a.risks) expect(r.stolen + r.used).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("hard fearless exhausts pools in late games more than soft fearless", () => {
    const hard = simulateSeries(newSeries("hard"), DEMO_TEAMS, DEFAULT_WEIGHTS, ids, { iterations: 80, seed: 5 });
    const soft = simulateSeries(newSeries("soft"), DEMO_TEAMS, DEFAULT_WEIGHTS, ids, { iterations: 80, seed: 5 });
    const ex = (r: typeof hard) => r.players.reduce((s, p) => s + (p.exhaustion[5] ?? 0) + (p.exhaustion[4] ?? 0), 0);
    expect(ex(hard)).toBeGreaterThanOrEqual(ex(soft));
  });
});

describe("scouting", () => {
  it("reports runway and burned champions after a game", () => {
    const s = newSeries("hard");
    s.games.push(createNextGame(s));
    s.games[0] = { ...autoDraft(s, s.games[0]!), winnerTeamId: s.teamAId };
    const sc = scoutTeam(s, DEMO_TEAM_BASALT, 2);
    expect(sc.players).toHaveLength(5);
    const burned = sc.players.reduce((n, p) => n + p.burned.length, 0);
    expect(burned).toBeGreaterThan(0);
    expect(sc.denialTargets.length).toBeGreaterThan(0);
  });
});
