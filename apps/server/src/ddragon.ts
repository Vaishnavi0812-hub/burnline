import fs from "node:fs";
import path from "node:path";
import type { Champion } from "@burnline/engine";

/**
 * Champion metadata from Riot's public Data Dragon CDN (no API key required).
 * Cached on disk so the app keeps working offline after the first successful fetch.
 */
export interface ChampionCatalog {
  version: string;
  champions: Champion[];
  source: "live" | "cache";
  fetchedAt: string;
}

const BASE = "https://ddragon.leagueoflegends.com";

export async function loadChampions(cacheDir: string, fetchImpl: typeof fetch = fetch): Promise<ChampionCatalog> {
  const cacheFile = path.join(cacheDir, "champions.json");
  try {
    const versions = (await (await fetchImpl(`${BASE}/api/versions.json`, { signal: AbortSignal.timeout(8000) })).json()) as string[];
    const version = versions[0]!;
    const res = await fetchImpl(`${BASE}/cdn/${version}/data/en_US/champion.json`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Data Dragon returned ${res.status}`);
    const body = (await res.json()) as { data: Record<string, { id: string; key: string; name: string; tags: string[]; image: { full: string } }> };
    const champions = Object.values(body.data)
      .map((c) => ({ id: c.id, key: c.key, name: c.name, tags: c.tags, image: c.image.full }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const catalog: ChampionCatalog = { version, champions, source: "live", fetchedAt: new Date().toISOString() };
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(catalog));
    return catalog;
  } catch (err) {
    if (fs.existsSync(cacheFile)) {
      const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as ChampionCatalog;
      return { ...cached, source: "cache" };
    }
    throw new Error(`Could not load champions from Data Dragon and no cache exists: ${(err as Error).message}`);
  }
}

/** Normalise a champion name from another source (e.g. GRID "Kai'Sa", "Wukong") to a Data Dragon id. */
export function makeChampionResolver(champions: Champion[]) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const map = new Map<string, string>();
  for (const c of champions) {
    map.set(norm(c.id), c.id);
    map.set(norm(c.name), c.id);
  }
  return (name: string): string | undefined => map.get(norm(name));
}
