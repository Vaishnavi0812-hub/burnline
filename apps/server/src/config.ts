import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../../..");

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? "127.0.0.1",
  dataDir: process.env.BURNLINE_DATA_DIR ?? path.join(ROOT, "data"),
  webDist: path.join(ROOT, "apps/web/dist"),
  gridApiKey: process.env.GRID_API_KEY ?? "",
  gridCentralUrl: process.env.GRID_CENTRAL_URL ?? "https://api-op.grid.gg/central-data/graphql",
  gridSeriesStateUrl: process.env.GRID_SERIES_STATE_URL ?? "https://api-op.grid.gg/live-data-feed/series-state/graphql",
  /** AI briefs are enabled when an Anthropic credential is present (API key or `ant auth login` profile). */
  aiEnabled: process.env.BURNLINE_AI !== "off",
  aiModel: process.env.BURNLINE_AI_MODEL ?? "claude-opus-5-6",
};
