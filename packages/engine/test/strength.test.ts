import { describe, expect, it } from "vitest";
import { StrengthIndex, compFeatures, type ProGame } from "../src/index.js";
import { ROLES } from "../src/types.js";

// Hand-built fixtures, not match data.
function game(id: string, date: string, blue: string[], red: string[], winner: "blue" | "red"): ProGame {
  const side = (team: string, champs: string[]) => ({ team, picks: ROLES.map((role, i) => ({ championId: champs[i]!, role, player: `${team}${i}` })), bans: [] });
  return { id, matchId: id, date, patch: "1", league: "L", tournament: "T", game: 1, blue: side("B", blue), red: side("R", red), winner, order: null };
}
const A = ["Gnar", "Vi", "Ahri", "Jinx", "Lulu"];
const Z = ["Jax", "Lee", "Zed", "Ezreal", "Nami"];

describe("StrengthIndex", () => {
  it("records champion, mirrored matchup and pair results", () => {
    const s = new StrengthIndex();
    for (let i = 0; i < 4; i++) s.add(game(`g${i}`, `2025-01-0${i + 1} 10:00:00`, A, Z, i < 3 ? "blue" : "red"));
    const r = s.records(3);
    expect(r.champ["TOP|Gnar"]).toEqual([4, 3]);
    expect(r.matchup["TOP|Gnar|Jax"]).toEqual([4, 3]);
    expect(r.matchup["TOP|Jax|Gnar"]).toEqual([4, 1]);
    expect(r.synergy["Ahri|Vi"]).toEqual([4, 3]);
    // Mirrored records give exactly opposite shrunk logits.
    const L = s.get();
    expect(L.matchup("TOP", "Gnar", "Jax")).toBeCloseTo(-L.matchup("TOP", "Jax", "Gnar"));
    const f = compFeatures(L, { TOP: "Gnar", JUNGLE: "Vi" }, { TOP: "Jax" });
    expect(f.matchup).toBeGreaterThan(0);
    expect(f.synergy).toBeGreaterThan(0);
  });

  it("drops records outside the rolling windows and below the minimum sample", () => {
    const s = new StrengthIndex();
    s.add(game("old", "2025-01-01 10:00:00", A, Z, "blue"));
    s.add(game("new", "2025-09-01 10:00:00", A, Z, "red"));
    s.advance(Date.parse("2025-09-02T00:00:00Z"));
    expect(s.records(1).champ["TOP|Gnar"]).toEqual([1, 0]); // 120-day champion window
    expect(s.records(1).matchup["TOP|Gnar|Jax"]).toEqual([2, 1]); // 365-day pair window
    expect(s.records(3).matchup["TOP|Gnar|Jax"]).toBeUndefined();
  });
});
