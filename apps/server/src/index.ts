import path from "node:path";
import { buildApp } from "./app.js";
import { config } from "./config.js";
import { Store } from "./db.js";
import { loadChampions } from "./ddragon.js";
import { probeAi } from "./brief.js";
import { SetupData } from "./setups.js";
import { ProData } from "./pro.js";
import { AccessControl, isLoopback } from "./access.js";

const store = new Store(path.join(config.dataDir, "burnline.db"));
if (store.seedIfEmpty()) console.log("Seeded fictional demo teams and a demo series.");
const catalog = await loadChampions(path.join(config.dataDir, "cache"));
console.log(`Champions: ${catalog.champions.length} from Data Dragon ${catalog.version} (${catalog.source})`);

const pro = new ProData(path.join(config.dataDir, "pro"));
const ps = pro.status();
console.log(ps.available ? `Pro data: ${ps.games} games from Leaguepedia (CC BY-SA)` : "Pro data: not found in data/pro");
// First run with pro data: a real Cloud9 vs Team Liquid Bo5 so the planner opens on real rosters.
if (ps.available && !store.getSeries("c9-vs-tl") && !store.getTeam("pro-cloud9")) {
  const ids = new Set(catalog.champions.map((c) => c.id));
  const a = pro.team("Cloud9");
  const b = pro.team("Team Liquid");
  if (a && b) {
    for (const t of [a, b]) {
      for (const p of t.players) p.pool = p.pool.filter((e) => ids.has(e.championId));
      store.saveTeam(t);
    }
    store.saveSeries({ id: "c9-vs-tl", name: "Cloud9 vs Team Liquid · Bo5 hard Fearless", teamAId: a.id, teamBId: b.id, bestOf: 5, fearless: "hard", games: [], createdAt: new Date().toISOString() });
    console.log("Seeded a real Cloud9 vs Team Liquid series from pro data.");
  }
}

const setups = new SetupData(path.join(config.dataDir, "grid"));
const st = setups.status();
console.log(st.available ? `Objective setups: ${st.games} games, ${st.spawns} spawns from local GRID data` : `Objective setups: unavailable (${st.reason})`);

const aiOk = await probeAi(config.aiEnabled);
console.log(`AI briefs: ${aiOk ? "Claude (" + config.aiModel + ")" : "deterministic template (no verified Anthropic credentials)"}`);

const access = new AccessControl({ token: config.accessToken, scope: config.accessScope, publicHost: !isLoopback(config.host) });
if (access.required) console.log(`Access: token required for ${access.scope === "all" ? "the whole API" : "GRID-derived data"}`);
else if (!isLoopback(config.host)) console.log("Access: no BURNLINE_ACCESS_TOKEN on a public address, so GRID-derived data is not served (licence).");
const app = await buildApp({ store, catalog, ai: { enabled: config.aiEnabled, model: config.aiModel }, setups, pro, access, webDist: config.webDist, logger: false });
await app.listen({ port: config.port, host: config.host });
console.log(`Burnline API listening on http://${config.host}:${config.port}`);
