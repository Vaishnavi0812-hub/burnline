import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../../..");

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? "127.0.0.1",
  dataDir: process.env.BURNLINE_DATA_DIR ?? path.join(ROOT, "data"),
  webDist: path.join(ROOT, "apps/web/dist"),
  /** AI briefs are enabled when an Anthropic credential is present (API key or `ant auth login` profile). */
  aiEnabled: process.env.BURNLINE_AI !== "off",
  aiModel: process.env.BURNLINE_AI_MODEL ?? "claude-opus-5-6",
  /** Hosted deployments: token that unlocks GRID-derived data (scope "grid") or the whole API (scope "all"). */
  accessToken: process.env.BURNLINE_ACCESS_TOKEN ?? "",
  accessScope: (process.env.BURNLINE_ACCESS_SCOPE === "all" ? "all" : "grid") as "grid" | "all",
};
