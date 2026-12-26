import { describe, expect, it } from "vitest";
import {
  evaluate,
  featureVector,
  fitLogistic,
  fitXObj,
  findings,
  predict,
  presence,
  teamProfile,
  wilson,
  type Frame,
  type ObjectiveInstance,
  type TeamInstance,
} from "../src/index.js";

// Unit-test fixtures only: small hand-built frames, not match data.
const PIT: [number, number] = [9866, 4414];
const far = [1000, 1000];
const near = [9800, 4500];

function frame(t: number, blueNear: number, redNear: number, nw: [number, number] = [10000, 10000]): Frame {
  const pos: number[][] = [];
  for (let i = 0; i < 5; i++) pos.push(i < blueNear ? near : far);
  for (let i = 0; i < 5; i++) pos.push(i < redNear ? near : far);
  return { t, pos, alive: new Array(10).fill(1), nw };
}

function instance(blueNear: number, redNear: number, taker: "blue" | "red", nw: [number, number] = [10000, 10000]): ObjectiveInstance {
  return {
    kind: "dragon",
    npc: "oceanDrake",
    pit: PIT,
    spawnAt: 300,
    takenAt: 330,
    taker,
    dragonsBefore: [0, 0],
    frames: [frame(200, 0, 0, nw), frame(240, 0, 0, nw), frame(300, blueNear, redNear, nw), frame(310, blueNear, redNear, nw)],
  };
}

describe("logistic regression", () => {
  it("recovers a clear signal and is calibrated on separable-ish data", () => {
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 400; i++) {
      const x = (i % 40) / 10 - 2;
      X.push([x]);
      y.push(x + ((i * 7919) % 13) / 13 - 0.5 > 0 ? 1 : 0);
    }
    const m = fitLogistic(X, y, ["x"], { lambda: 0.1 });
    expect(m.weights[1]).toBeGreaterThan(1);
    expect(predict(m, [2])).toBeGreaterThan(0.9);
    expect(predict(m, [-2])).toBeLessThan(0.1);
    const metrics = evaluate(X.map((x) => predict(m, x)), y);
    expect(metrics.auc).toBeGreaterThan(0.95);
  });

  it("computes AUC with ties and Wilson intervals", () => {
    expect(evaluate([0.1, 0.4, 0.35, 0.8], [0, 0, 1, 1]).auc).toBeCloseTo(0.75);
    expect(evaluate([0.5, 0.5], [0, 1]).auc).toBeCloseTo(0.5);
    const [lo, hi] = wilson(5, 10);
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
  });
});

describe("objective setups", () => {
  it("counts committed and absent players by role", () => {
    const p = presence(frame(0, 3, 1), "blue", PIT);
    expect(p.committed).toBe(3);
    expect(p.absent).toEqual([3, 4]);
    expect(presence(frame(0, 3, 1), "red", PIT).committed).toBe(1);
  });

  it("builds perspective-symmetric feature vectors", () => {
    const inst = instance(4, 1, "blue", [12000, 10000]);
    const b = featureVector(inst, "blue", 300, true)!;
    const r = featureVector(inst, "red", 300, true)!;
    expect(b.length).toBe(r.length);
    b.forEach((v, i) => expect(v + r[i]!).toBeCloseTo(0));
  });

  it("learns that the side with more players at the pit takes the objective", () => {
    const data = [];
    for (let i = 0; i < 120; i++) {
      const blueNear = i % 5;
      const redNear = (i * 3) % 5;
      const taker = blueNear === redNear ? (i % 2 ? "blue" : "red") : blueNear > redNear ? "blue" : "red";
      data.push({ inst: instance(blueNear, redNear, taker), date: i < 80 ? "2025-06-01" : "2026-03-01" });
    }
    const m = fitXObj(data, "2026-01-01");
    expect(m.evaluation.setup.auc).toBeGreaterThan(m.evaluation.pre.auc);
    expect(m.evaluation.setup.auc).toBeGreaterThan(0.8);
  });

  it("profiles a team against the league and reports only well-supported differences", () => {
    const mk = (inst: ObjectiveInstance, side: "blue" | "red", g: number): TeamInstance => ({
      inst,
      side,
      seriesId: "s",
      gameId: `g${g}`,
      gameNumber: 1,
      date: "2025-01-01",
      opponent: "X",
    });
    // Our team never shows up at the spawn; the league usually does.
    const ours = Array.from({ length: 30 }, (_, g) => mk(instance(0, 4, "red"), "blue", g));
    const others = Array.from({ length: 200 }, (_, g) => mk(instance(3, 2, g % 2 ? "blue" : "red"), "blue", g + 100));
    const team = teamProfile("Ours", ours, null);
    const league = teamProfile("League", [...ours, ...others], null);
    const dragon = team.kinds.find((k) => k.kind === "dragon")!;
    expect(dragon.concedeRate).toBe(1);
    expect(dragon.takeRate).toBe(0);
    const f = findings(team, league);
    expect(f.some((x) => x.metric === "concedeRate")).toBe(true);
    expect(f.every((x) => Math.abs(x.z) >= 2)).toBe(true);
  });
});

describe("counterSetup", () => {
  it("weights league cells by the opponent's commitment mix and shrinks thin cells", async () => {
    const { counterSetup } = await import("../src/setups.js");
    const grid = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0] as [number, number]));
    grid[3]![1] = [100, 80]; // 3 vs 1: 80%
    grid[3]![4] = [100, 20]; // 3 vs 4: 20%
    grid[2]![1] = [1, 1]; // a single spawn should barely move the estimate
    const opts = counterSetup(grid, [0, 3, 0, 0, 1, 0]); // opponent commits 1 three times out of four
    expect(opts[3]!.takeRate).toBeGreaterThan(0.6);
    expect(opts[3]!.takeRate).toBeLessThan(0.7);
    expect(opts[3]!.support).toBe(100);
    expect(opts[2]!.takeRate).toBeLessThan(0.8);
    expect(opts).toHaveLength(6);
  });
});
