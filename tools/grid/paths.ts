import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
export const root = resolve(fileURLToPath(import.meta.url), "../../..");
/** The official hackathon GRID data, cloned next to this repository (never inside it). */
export const dataDir = resolve(process.env.STL_DATA_DIR ?? join(root, "..", "stl-hackathon-2026-grid-starter"));
/** Derived, licensed data: git-ignored, never published. */
export const gridOut = join(root, "data", "grid");
