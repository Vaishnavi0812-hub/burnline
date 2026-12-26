import path from "node:path";
import { buildApp } from "./app.js";
import { config } from "./config.js";
import { Store } from "./db.js";
import { loadChampions } from "./ddragon.js";
import { GridClient } from "./grid.js";
import { probeAi } from "./brief.js";
import { SetupData } from "./setups.js";

const store = new Store(path.join(config.dataDir, "burnline.db"));
if (store.seedIfEmpty()) console.log("Seeded fictional demo teams and a demo series.");
const catalog = await loadChampions(path.join(config.dataDir, "cache"));
console.log(`Champions: ${catalog.champions.length} from Data Dragon ${catalog.version} (${catalog.source})`);
const grid = new GridClient(config.gridApiKey, config.gridCentralUrl, config.gridSeriesStateUrl);
console.log(`GRID: ${grid.configured ? "key configured" : "not configured (set GRID_API_KEY to enable imports)"}`);

const setups = new SetupData(path.join(config.dataDir, "grid"));
const st = setups.status();
console.log(st.available ? `Objective setups: ${st.games} games, ${st.spawns} spawns from local GRID data` : `Objective setups: unavailable (${st.reason})`);

const aiOk = await probeAi(config.aiEnabled);
console.log(`AI briefs: ${aiOk ? "Claude (" + config.aiModel + ")" : "deterministic template (no verified Anthropic credentials)"}`);

const app = await buildApp({ store, catalog, grid, ai: { enabled: config.aiEnabled, model: config.aiModel }, setups, webDist: config.webDist, logger: false });
await app.listen({ port: config.port, host: config.host });
console.log(`Burnline API listening on http://${config.host}:${config.port}`);
