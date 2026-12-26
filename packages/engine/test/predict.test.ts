import { describe, expect, it } from "vitest";
import { DRAFT_FEATURES, DraftIndex, RankTally, draftSteps, fitConditionalLogit, rankOf, scoreSituation, situationFeatures, type ChoiceEvent, type ProGame } from "../src/index.js";
import { ROLES } from "../src/types.js";

// Hand-built fixtures, not match data.
function game(id: string, date: string, matchId: string, n: number, blueChamps: string[], redChamps: string[]): ProGame {
  const side = (team: string, champs: string[], tag: string) => ({ team, picks: ROLES.map((role, i) => ({ championId: champs[i]!, role, player: `${tag}${i}` })), bans: ["BanA"] });
  const order: ProGame["order"] = [];
  for (let i = 0; i < 6; i++) order.push({ type: "b", side: i % 2 ? "r" : "b", championId: `X${id}${i}` });
  const seq: Array<["b" | "r", number]> = [["b", 0], ["r", 0], ["r", 1], ["b", 1], ["b", 2], ["r", 2]];
  for (const [s, i] of seq) order.push({ type: "p", side: s, championId: (s === "b" ? blueChamps : redChamps)[i]! });
  for (let i = 0; i < 4; i++) order.push({ type: "b", side: i % 2 ? "b" : "r", championId: `Y${id}${i}` });
  for (const [s, i] of [["r", 3], ["b", 3], ["b", 4], ["r", 4]] as Array<["b" | "r", number]>) order.push({ type: "p", side: s, championId: (s === "b" ? blueChamps : redChamps)[i]! });
  return { id, matchId, date, patch: "1", league: "L", tournament: "T", game: n, blue: side("Owls", blueChamps, "o"), red: side("Crabs", redChamps, "c"), winner: "blue", order };
}

describe("DraftIndex", () => {
  it("counts per player and role, and expires games past each window", () => {
    const idx = new DraftIndex();
    idx.add(game("a", "2025-01-01 10:00:00", "m1", 1, ["A", "B", "C", "D", "E"], ["F", "G", "H", "I", "J"]));
    idx.add(game("b", "2025-12-01 10:00:00", "m2", 1, ["A", "B", "C", "D", "E"], ["F", "G", "H", "I", "J"]));
    idx.advance(Date.parse("2025-12-02T00:00:00Z"));
    expect(idx.player.get("o0|TOP")?.get("A")).toBe(2); // 365-day window keeps both
    expect(idx.metaGames).toBe(1); // 30-day window keeps only the December game
    expect(idx.recent.get("o0|TOP")?.get("A")).toBe(1);
    idx.advance(Date.parse("2027-01-01T00:00:00Z"));
    expect(idx.player.get("o0|TOP")?.get("A")).toBe(0);
  });
});

describe("draftSteps", () => {
  it("walks the recorded order, tracking filled roles and Fearless burns", () => {
    const g = game("g", "2025-02-01 10:00:00", "m", 2, ["A", "B", "C", "D", "E"], ["F", "G", "H", "I", "J"]);
    const steps = [...draftSteps(g, new Set(["Burned"]))];
    expect(steps).toHaveLength(20);
    expect(steps[0]!.situation.unavailable.has("Burned")).toBe(true);
    const lastBluePick = steps.find((s) => s.step === 18)!;
    expect(lastBluePick.type).toBe("pick");
    expect(lastBluePick.situation.ownFilled).toEqual(["TOP", "JUNGLE", "MID", "BOT"]);
    expect(lastBluePick.situation.unavailable.has("D")).toBe(true);
  });
});

describe("conditional logit", () => {
  it("recovers the sign and rough size of a planted weight", () => {
    const K = DRAFT_FEATURES.length;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const events: ChoiceEvent[] = [];
    for (let e = 0; e < 600; e++) {
      const n = 12;
      const X = new Float64Array(n * K);
      for (let i = 0; i < n * K; i++) X[i] = rnd() * 2 - 1;
      const p = scoreSituation({ features: ["presence"], weights: [2] }, X, n);
      let u = rnd();
      let chosen = 0;
      while (chosen < n - 1 && (u -= p[chosen]!) > 0) chosen++;
      events.push({ X, chosen });
    }
    const m = fitConditionalLogit(events, ["presence", "ownComfort"], 0.1);
    expect(m.weights[0]).toBeGreaterThan(1.4);
    expect(m.weights[0]).toBeLessThan(2.6);
    expect(Math.abs(m.weights[1]!)).toBeLessThan(0.4);
  });

  it("features favour a player's comfort pick in an open role", () => {
    const idx = new DraftIndex();
    for (let i = 0; i < 5; i++) idx.add(game(`h${i}`, `2025-01-0${i + 1} 10:00:00`, `m${i}`, 1, ["A", "B", "C", "D", "E"], ["F", "G", "H", "I", "J"]));
    idx.advance(Date.parse("2025-01-10T00:00:00Z"));
    const X = situationFeatures(
      idx,
      { team: "Owls", opponent: "Crabs", ownPlayers: { TOP: "o0", JUNGLE: "o1", MID: "o2", BOT: "o3", SUPPORT: "o4" }, oppPlayers: {}, ownFilled: ["JUNGLE"], oppFilled: [], unavailable: new Set() },
      ["A", "B", "F"],
    );
    const col = DRAFT_FEATURES.indexOf("ownComfort");
    const K = DRAFT_FEATURES.length;
    expect(X[0 * K + col]).toBeCloseTo(Math.log1p(5)); // A: o0's top pick, role open
    expect(X[1 * K + col]).toBe(0); // B: jungle already filled
    expect(X[2 * K + col]).toBe(0); // F: not ours
  });
});

describe("ranking metrics", () => {
  it("ranks pessimistically on ties and tallies hit rates", () => {
    expect(rankOf([0.5, 0.2, 0.5], 0)).toBe(2);
    const t = new RankTally();
    t.add(1, 0.5);
    t.add(7, 0.1);
    const r = t.result();
    expect(r.hit1).toBe(0.5);
    expect(r.hit10).toBe(1);
    expect(r.logLoss).toBeCloseTo((-Math.log(0.5) - Math.log(0.1)) / 2);
  });
});
