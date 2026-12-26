/**
 * Extract every League of Legends series in the official hackathon GRID data into
 * compact per-series records in data/grid/series/ (git-ignored; never commit them).
 *
 *   STL_DATA_DIR=../stl-hackathon-2026-grid-starter npx tsx tools/grid/extract.ts
 *
 * Work is split across processes (default: CPU count - 2). Already-extracted series
 * are skipped, so the command can be stopped and resumed. --force re-extracts.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readSeries } from "./feed.js";
import { parseCsv } from "./csv.js";
import { RoleResolver } from "./roles.js";

import { dataDir, gridOut } from "./paths.js";
export const outDir = join(gridOut, "series");

const args = process.argv.slice(2);
const shardArg = args.find((a) => a.startsWith("--shard="));
const force = args.includes("--force");

async function runShard(index: number, count: number) {
  const rows = parseCsv(readFileSync(join(dataDir, "lol", "series.csv"), "utf8"));
  const roles = new RoleResolver();
  let done = 0;
  for (let i = index; i < rows.length; i += count) {
    const row = rows[i];
    const out = join(outDir, `${row.series_id}.json`);
    if (!force && existsSync(out)) continue;
    const t0 = Date.now();
    try {
      const rec = await readSeries(join(dataDir, row.file), row.series_id);
      let reordered = 0;
      for (const g of rec.games) {
        for (const p of [...g.blue.players, ...g.red.players]) p.name = p.name.trim();
        if (roles.apply(g).reordered) reordered++;
      }
      writeFileSync(out, JSON.stringify({ ...rec, event: row.event, stage: row.stage, scheduled: row.scheduled_start }));
      done++;
      process.stdout.write(`[${index}] ${row.series_id} ${rec.games.length} games (${reordered} role-reordered) ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
    } catch (err) {
      process.stdout.write(`[${index}] ${row.series_id} FAILED: ${(err as Error).message}\n`);
    }
  }
  process.stdout.write(`[${index}] shard finished, ${done} extracted\n`);
}

async function main() {
  if (!existsSync(join(dataDir, "lol", "series.csv"))) {
    console.error(
      `GRID data not found at ${dataDir}.\n` +
        "Clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter next to this repository\n" +
        "(sparse checkout of lol and meta is enough), or set STL_DATA_DIR.",
    );
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });
  if (shardArg) {
    const [i, n] = shardArg.slice(8).split("/").map(Number);
    await runShard(i, n);
    return;
  }
  const n = Math.max(1, Number(process.env.GRID_WORKERS ?? cpus().length - 2));
  console.log(`Extracting from ${dataDir} with ${n} workers…`);
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: n }, (_, i) =>
      new Promise<void>((res, rej) => {
        const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), `--shard=${i}/${n}`, ...(force ? ["--force"] : [])], {
          stdio: ["ignore", "inherit", "inherit"],
          env: process.env,
        });
        child.on("exit", (code) => (code === 0 ? res() : rej(new Error(`worker ${i} exited ${code}`))));
      }),
    ),
  );
  console.log(`Done in ${((Date.now() - t0) / 60000).toFixed(1)} min.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
