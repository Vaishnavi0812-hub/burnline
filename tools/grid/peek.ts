/** Debug helper: extract one series and print a summary (no files written). */
import { join } from "node:path";
import { readSeries } from "./feed.js";
import { dataDir } from "./paths.js";
async function main() {
const id = process.argv[2] ?? "2754338";
const t0 = Date.now();
const s = await readSeries(join(dataDir, "lol", `events_${id}_grid.jsonl.zst`), id);
console.log(`series ${id}: ${s.games.length} games in ${Date.now() - t0} ms, valid=${s.valid}, format=${JSON.stringify(s.format)}`);
for (const g of s.games) {
  console.log(`G${g.number} ${g.blue.name} vs ${g.red.name} winner=${g.winner} patch=${g.patch} dur=${g.duration}s draft=${g.draft.length} kills=${g.kills.length}`);
  console.log("  " + g.blue.players.map((p) => p.name + "/" + p.champion).join(", "));
  for (const o of g.objectives)
    console.log(`  ${o.kind.padEnd(7)} ${o.npc.padEnd(16)} spawn=${o.spawnAt} taken=${o.takenAt} by=${o.taker} split=${o.split ?? ""} frames=${o.frames.length} dragonsBefore=${o.dragonsBefore}`);
}
}
main();
