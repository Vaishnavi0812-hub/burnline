/**
 * Build Burnline's objective-setup scouting data from the extracted GRID series:
 *   1. fit the expected-objective-control (xObj) models on 2025 games and evaluate
 *      them on 2026 games (time split: no leakage from the future);
 *   2. refit on everything for use in the app;
 *   3. profile every team, and the league, per objective type;
 *   4. write data/grid/setups.json (git-ignored: derived from licensed data).
 *
 *   npx tsx tools/grid/build-setups.ts
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  commitTable,
  counterSetup,
  evaluate,
  frameAt,
  presence,
  evaluate,
  featureVector,
  OBJECTIVE_KINDS,
  PRE_OFFSET,
  predict,
  findings,
  fitXObj,
  teamProfile,
  type LabelledInstance,
  type MapSide,
  type TeamInstance,
} from "../../packages/engine/src/index.js";
import { parseCsv } from "./csv.js";
import { dataDir, gridOut } from "./paths.js";
import type { SeriesRecord } from "./feed.js";

const TRAIN_UNTIL = "2026-01-01";

interface StoredSeries extends SeriesRecord {
  event: string;
  stage: string;
  scheduled: string;
}

function main() {
  const seriesDir = join(gridOut, "series");
  const files = readdirSync(seriesDir).filter((f) => f.endsWith(".json"));
  if (!files.length) throw new Error("No extracted series. Run tools/grid/extract.ts first.");

  // Current team names by GRID team id (names change between splits).
  const teamRows = parseCsv(readFileSync(join(dataDir, "meta", "teams.csv"), "utf8")).filter((r) => r.title === "lol");
  const teamName = new Map(teamRows.map((r) => [r.team_id, r.name]));

  const labelled: LabelledInstance[] = [];
  const byTeam = new Map<string, TeamInstance[]>();
  const league: TeamInstance[] = [];
  const teamGames = new Map<string, number>();
  const teamEvents = new Map<string, Set<string>>();
  let games = 0;
  let skippedInvalid = 0;

  for (const f of files) {
    const s = JSON.parse(readFileSync(join(seriesDir, f), "utf8")) as StoredSeries;
    if (!s.valid) {
      skippedInvalid++;
      continue;
    }
    const date = s.scheduled.slice(0, 10);
    for (const g of s.games) {
      games++;
      for (const side of ["blue", "red"] as MapSide[]) {
        const id = g[side].teamId;
        teamGames.set(id, (teamGames.get(id) ?? 0) + 1);
        if (!teamEvents.has(id)) teamEvents.set(id, new Set());
        teamEvents.get(id)!.add(s.event);
      }
      for (const inst of g.objectives) {
        labelled.push({ inst, date });
        for (const side of ["blue", "red"] as MapSide[]) {
          const me = g[side];
          const opp = g[side === "blue" ? "red" : "blue"];
          const item: TeamInstance = {
            inst,
            side,
            seriesId: s.seriesId,
            gameId: g.gameId,
            gameNumber: g.number,
            date,
            opponent: teamName.get(opp.teamId) ?? opp.name,
          };
          league.push(item);
          if (!byTeam.has(me.teamId)) byTeam.set(me.teamId, []);
          byTeam.get(me.teamId)!.push(item);
        }
      }
    }
  }

  console.log(`${files.length} series (${skippedInvalid} invalid skipped), ${games} games, ${labelled.length} objective spawns.`);

  // 1. Honest evaluation: train on 2025, test on 2026.
  const evalModels = fitXObj(labelled, TRAIN_UNTIL);
  const e = evalModels.evaluation;
  const row = (name: string, m: typeof e.setup) =>
    `${name.padEnd(30)} n=${m.n}  logloss=${m.logLoss.toFixed(4)}  brier=${m.brier.toFixed(4)}  AUC=${m.auc.toFixed(3)}  acc=${(m.accuracy * 100).toFixed(1)}%`;
  console.log(`\nHeld-out evaluation (train < ${TRAIN_UNTIL}: ${e.train} spawns; test: ${e.test} spawns, both sides each)`);
  console.log(row("gold only, 60 s before spawn", e.baseline));
  console.log(row("state, 60 s before spawn", e.pre));
  console.log(row("state + setup, at spawn", e.setup));

  // Per-kind held-out metrics: where does positioning add the most?
  const byKind = OBJECTIVE_KINDS.map((kind) => {
    const test = labelled.filter((d) => d.date >= TRAIN_UNTIL && d.inst.kind === kind && d.inst.taker);
    const pPre: number[] = [];
    const pSet: number[] = [];
    const y: number[] = [];
    for (const { inst } of test)
      for (const side of ["blue", "red"] as MapSide[]) {
        const xp = featureVector(inst, side, inst.spawnAt - PRE_OFFSET, false);
        const xs = featureVector(inst, side, inst.spawnAt, true);
        if (!xp || !xs) continue;
        pPre.push(predict(evalModels.pre, xp));
        pSet.push(predict(evalModels.setup, xs));
        y.push(inst.taker === side ? 1 : 0);
      }
    return { kind, n: y.length / 2, pre: evaluate(pPre, y), setup: evaluate(pSet, y) };
  }).filter((k) => k.n > 0);
  for (const k of byKind)
    console.log(`  ${k.kind.padEnd(8)} spawns=${String(k.n).padStart(5)}  AUC ${k.pre.auc.toFixed(3)} -> ${k.setup.auc.toFixed(3)}  logloss ${k.pre.logLoss.toFixed(3)} -> ${k.setup.logLoss.toFixed(3)}`);
  // 2. Refit on everything for the app.
  const all = fitXObj(labelled, "9999-12-31");
  const models = { pre: all.pre, setup: all.setup };

  // 2b. Commit table: league take rates by both sides' commitment at spawn. Validate the
  // counter-setup estimate the same way: table from games before 2026, scored on 2026 spawns.
  const trainTable = commitTable(league.filter((i) => i.date < TRAIN_UNTIL));
  const testItems = league.filter((i) => i.date >= TRAIN_UNTIL && i.inst.taker !== null);
  const cp: number[] = [];
  const cy: number[] = [];
  for (const it of testItems) {
    const f = frameAt(it.inst.frames, it.inst.spawnAt);
    if (!f) continue;
    const me = presence(f, it.side, it.inst.pit).committed;
    const opp = presence(f, it.side === "blue" ? "red" : "blue", it.inst.pit).committed;
    const hist = [0, 0, 0, 0, 0, 0];
    hist[opp] = 1;
    cp.push(counterSetup(trainTable[it.inst.kind].all, hist)[me]!.takeRate);
    cy.push(it.inst.taker === it.side ? 1 : 0);
  }
  const commitEval = evaluate(cp, cy);
  console.log(`\nCommit table (both sides' committed counts only), 2026 spawns: AUC ${commitEval.auc.toFixed(3)}, log loss ${commitEval.logLoss.toFixed(4)}, n=${commitEval.n}`);
  const commits = commitTable(league);

  // 3. Profiles.
  const leagueProfile = teamProfile("League", league, models);
  const teams = [...byTeam.entries()]
    .map(([id, items]) => {
      const profile = teamProfile(teamName.get(id) ?? id, items, models);
      return {
        id,
        name: teamName.get(id) ?? id,
        games: teamGames.get(id) ?? 0,
        events: [...(teamEvents.get(id) ?? [])],
        profile,
        findings: findings(profile, leagueProfile),
        instances: items.map((i) => ({
          seriesId: i.seriesId,
          gameId: i.gameId,
          gameNumber: i.gameNumber,
          date: i.date,
          side: i.side,
          opponent: i.opponent,
          kind: i.inst.kind,
          npc: i.inst.npc,
          spawnAt: i.inst.spawnAt,
          takenAt: i.inst.takenAt,
          taker: i.inst.taker,
        })),
      };
    })
    .sort((a, b) => b.games - a.games);

  const out = {
    generatedAt: new Date().toISOString(),
    source: "Official Sky's The Limit 2026 GRID data (licensed for the hackathon only; never redistribute).",
    games,
    spawns: labelled.length,
    evaluation: { ...e, byKind, commitTable: { auc: commitEval.auc, logLoss: commitEval.logLoss, brier: commitEval.brier, n: commitEval.n } },
    commits,
    models,
    league: leagueProfile,
    teams,
  };
  writeFileSync(join(gridOut, "setups.json"), JSON.stringify(out));
  console.log(`\nWrote data/grid/setups.json: ${teams.length} teams.`);

  const pick = teams.find((t) => /cloud9/i.test(t.name));
  if (pick) {
    console.log(`\n${pick.name} (${pick.games} games) findings:`);
    for (const f of pick.findings.slice(0, 12)) console.log(` z=${f.z.toFixed(1).padStart(5)}  ${f.text}`);
    for (const k of pick.profile.kinds)
      console.log(
        ` ${k.kind.padEnd(8)} n=${k.n} take=${(k.takeRate * 100).toFixed(0)}% commit=${k.committed.toFixed(2)} vs ${k.opponentCommitted.toFixed(2)} concede=${(k.concedeRate * 100).toFixed(0)}% ready=${(k.readyRate * 100).toFixed(0)}% play=${k.playCommitted.toFixed(2)} vs ${k.playOpponentCommitted.toFixed(2)} setupAdded=${(k.setupAdded * 100).toFixed(1)}pp execution=${(k.execution * 100).toFixed(1)}pp`,
      );
  }
  console.log("\nLeague:");
  for (const k of leagueProfile.kinds)
    console.log(
      ` ${k.kind.padEnd(8)} n=${k.n} commit=${k.committed.toFixed(2)} concede=${(k.concedeRate * 100).toFixed(0)}% behind-concede=${(k.byGold.behind.concedeRate * 100).toFixed(0)}% ready=${(k.readyRate * 100).toFixed(0)}% play=${k.playCommitted.toFixed(2)} absent=${k.absentRole.map((x) => (x * 100).toFixed(0)).join("/")}`,
    );
  console.log("\nSetup model weights (standardised):");
  models.setup.features.forEach((f, i) => console.log(`  ${f.padEnd(16)} ${models.setup.weights[i + 1]!.toFixed(3)}`));
}

main();
