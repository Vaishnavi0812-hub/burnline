import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import * as z from "zod/v4";
import {
  applyAction,
  buildContext,
  createNextGame,
  DEFAULT_WEIGHTS,
  DraftError,
  isDraftComplete,
  isSeriesOver,
  recommend,
  ROLES,
  scoutTeam,
  simulateSeries,
  undoAction,
  type EngineWeights,
  type Series,
  type Team,
} from "@burnline/engine";
import { Store } from "./db.js";
import { makeChampionResolver, type ChampionCatalog } from "./ddragon.js";
import { aiStatus, buildPacket, generateBrief } from "./brief.js";
import type { SetupData } from "./setups.js";
import type { ProData } from "./pro.js";
import { AccessControl } from "./access.js";

export interface AppDeps {
  store: Store;
  catalog: ChampionCatalog;
  ai: { enabled: boolean; model: string };
  /** Objective-setup scouting from the local, licensed GRID data (optional). */
  setups?: SetupData;
  /** Public pro-match data (Leaguepedia, CC BY-SA) for real rosters and pools (optional). */
  pro?: ProData;
  /** Token gate for hosted deployments (GRID-derived data must not be public). */
  access?: AccessControl;
  webDist?: string;
  logger?: boolean;
}

const RoleZ = z.enum(ROLES);
const TierZ = z.enum(["S", "A", "B", "C"]);
const SourceZ = z.enum(["manual", "grid", "demo", "csv", "leaguepedia"]);
const PoolEntryZ = z.object({
  championId: z.string().min(1),
  tier: TierZ,
  games: z.number().int().min(0).optional(),
  wins: z.number().int().min(0).optional(),
  source: SourceZ.default("manual"),
});
const TeamInputZ = z.object({
  name: z.string().trim().min(1).max(60),
  tag: z.string().trim().min(1).max(6),
  source: SourceZ.default("manual"),
  notes: z.string().max(500).optional(),
  players: z
    .array(z.object({ id: z.string().optional(), handle: z.string().trim().min(1).max(32), role: RoleZ, pool: z.array(PoolEntryZ).max(60) }))
    .length(5)
    .refine((ps) => new Set(ps.map((p) => p.role)).size === 5, "Each role must appear exactly once"),
});
const WeightsZ = z
  .object({
    denyNow: z.number().min(0).max(3),
    denyFuture: z.number().min(0).max(3),
    futureCost: z.number().min(0).max(3),
    winProbability: z.number().min(0.05).max(0.95),
  })
  .partial()
  .optional();
const SeriesInputZ = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  teamAId: z.string(),
  teamBId: z.string(),
  bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]),
  fearless: z.enum(["hard", "soft", "off"]),
});

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

function mergeWeights(w?: Partial<EngineWeights>): EngineWeights {
  return { ...DEFAULT_WEIGHTS, ...(w ?? {}) };
}

/** Parse "role,handle,champion,tier[,games,wins]" CSV lines into pool updates. */
export function parseCsvPools(text: string, resolve: (n: string) => string | undefined) {
  const rows: Array<{ role: (typeof ROLES)[number]; handle: string; championId: string; tier: "S" | "A" | "B" | "C"; games?: number; wins?: number }> = [];
  const errors: string[] = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .forEach((line, i) => {
      const cells = line.split(",").map((c) => c.trim());
      if (i === 0 && cells[0]?.toLowerCase() === "role") return; // header
      const [role, handle, champ, tier, games, wins] = cells;
      const R = role?.toUpperCase();
      const id = champ ? resolve(champ) : undefined;
      if (!R || !(ROLES as readonly string[]).includes(R)) return errors.push(`Line ${i + 1}: unknown role "${role}"`);
      if (!handle) return errors.push(`Line ${i + 1}: missing handle`);
      if (!id) return errors.push(`Line ${i + 1}: unknown champion "${champ}"`);
      const T = (tier ?? "").toUpperCase();
      if (!["S", "A", "B", "C"].includes(T)) return errors.push(`Line ${i + 1}: tier must be S/A/B/C`);
      rows.push({ role: R as (typeof ROLES)[number], handle, championId: id, tier: T as "S", games: games ? Number(games) : undefined, wins: wins ? Number(wins) : undefined });
    });
  return { rows, errors };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { store, catalog } = deps;
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 1_000_000 });
  const champIds = new Set(catalog.champions.map((c) => c.id));
  const resolveChampion = makeChampionResolver(catalog.champions);
  const access = deps.access ?? new AccessControl();

  app.addHook("onRequest", async (req, reply) => {
    const denied = access.check(req);
    if (denied) return reply.status(denied.status).send(denied.body);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof DraftError) return reply.status(409).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.status(status).send({ error: status >= 500 ? "Internal server error" : (err as Error).message });
  });

  const getTeamOr404 = (id: string) => {
    const t = store.getTeam(id);
    if (!t) throw new HttpError(404, `Team ${id} not found`);
    return t;
  };
  const getSeriesOr404 = (id: string) => {
    const s = store.getSeries(id);
    if (!s) throw new HttpError(404, `Series ${id} not found`);
    return s;
  };
  const seriesTeams = (s: Series): Team[] => [getTeamOr404(s.teamAId), getTeamOr404(s.teamBId)];
  const validateChampions = (t: { players: Array<{ pool: Array<{ championId: string }> }> }) => {
    const bad = t.players.flatMap((p) => p.pool.map((e) => e.championId)).filter((c) => !champIds.has(c));
    if (bad.length) throw new HttpError(400, `Unknown champion ids: ${[...new Set(bad)].join(", ")}`);
  };

  // ---------- meta ----------
  app.get("/api/health", async (req) => ({
    ok: true,
    ddragon: { version: catalog.version, source: catalog.source, champions: catalog.champions.length },
    pro: (() => {
      const st = deps.pro?.status();
      return st?.available ? { available: true, games: st.games } : { available: false };
    })(),
    setups: (() => {
      const st = deps.setups?.status();
      return st?.available ? { available: true, games: st.games } : { available: false };
    })(),
    ai: aiStatus(deps.ai.enabled),
    access: access.status(req),
  }));

  app.get("/api/access", async (req) => access.status(req));
  app.post("/api/access", async (req, reply) => {
    const { token } = parse(z.object({ token: z.string().min(1).max(200) }), req.body);
    if (!access.required) return access.status(req);
    if (!access.matches(token)) throw new HttpError(401, "That access token is not valid");
    access.setCookie(reply, req.protocol === "https");
    return { required: true, scope: access.scope, authorized: true, gridAllowed: true };
  });
  app.delete("/api/access", async (_req, reply) => {
    access.clearCookie(reply);
    return reply.status(204).send();
  });
  app.get("/api/champions", async () => ({ version: catalog.version, champions: catalog.champions }));

  // ---------- teams ----------
  app.get("/api/teams", async () => store.listTeams());
  app.get<{ Params: { id: string } }>("/api/teams/:id", async (req) => getTeamOr404(req.params.id));
  app.post("/api/teams", async (req, reply) => {
    const input = parse(TeamInputZ, req.body);
    validateChampions(input);
    const id = randomUUID();
    const team: Team = { id, ...input, players: input.players.map((p) => ({ ...p, id: p.id ?? `${id}-${p.role.toLowerCase()}` })) };
    reply.status(201);
    return store.saveTeam(team);
  });
  app.put<{ Params: { id: string } }>("/api/teams/:id", async (req) => {
    const existing = getTeamOr404(req.params.id);
    const input = parse(TeamInputZ, req.body);
    validateChampions(input);
    return store.saveTeam({ ...existing, ...input, players: input.players.map((p) => ({ ...p, id: p.id ?? `${existing.id}-${p.role.toLowerCase()}` })) });
  });
  app.delete<{ Params: { id: string } }>("/api/teams/:id", async (req, reply) => {
    const using = store.seriesUsingTeam(req.params.id);
    if (using.length) throw new HttpError(409, `Team is used by ${using.length} series; delete those first`);
    if (!store.deleteTeam(req.params.id)) throw new HttpError(404, "Team not found");
    return reply.status(204).send();
  });
  app.post<{ Params: { id: string } }>("/api/teams/:id/import-csv", async (req) => {
    const team = getTeamOr404(req.params.id);
    const { csv, mode } = parse(z.object({ csv: z.string().max(200_000), mode: z.enum(["merge", "replace"]).default("merge") }), req.body);
    const { rows, errors } = parseCsvPools(csv, resolveChampion);
    if (!rows.length) throw new HttpError(400, errors.length ? errors.slice(0, 10).join("; ") : "No rows found");
    const players = team.players.map((p) => {
      const mine = rows.filter((r) => r.role === p.role);
      if (!mine.length) return p;
      const pool = mode === "replace" ? [] : [...p.pool];
      for (const r of mine) {
        const entry = { championId: r.championId, tier: r.tier, games: r.games, wins: r.wins, source: "csv" as const };
        const i = pool.findIndex((e) => e.championId === r.championId);
        if (i >= 0) pool[i] = entry;
        else pool.push(entry);
      }
      return { ...p, handle: mine[0]!.handle || p.handle, pool };
    });
    return { team: store.saveTeam({ ...team, players }), imported: rows.length, errors };
  });

  // ---------- series ----------
  app.get("/api/series", async () => store.listSeries());
  app.get<{ Params: { id: string } }>("/api/series/:id", async (req) => getSeriesOr404(req.params.id));
  app.post("/api/series", async (req, reply) => {
    const input = parse(SeriesInputZ, req.body);
    if (input.teamAId === input.teamBId) throw new HttpError(400, "Pick two different teams");
    const a = getTeamOr404(input.teamAId);
    const b = getTeamOr404(input.teamBId);
    const s: Series = {
      id: randomUUID(),
      name: input.name ?? `${a.name} vs ${b.name} · Bo${input.bestOf} ${input.fearless === "off" ? "Standard" : `${input.fearless} Fearless`}`,
      teamAId: a.id,
      teamBId: b.id,
      bestOf: input.bestOf,
      fearless: input.fearless,
      games: [],
      createdAt: new Date().toISOString(),
    };
    reply.status(201);
    return store.saveSeries(s);
  });
  app.delete<{ Params: { id: string } }>("/api/series/:id", async (req, reply) => {
    if (!store.deleteSeries(req.params.id)) throw new HttpError(404, "Series not found");
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/series/:id/games", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const { blueTeamId } = parse(z.object({ blueTeamId: z.string().optional() }), req.body ?? {});
    if (isSeriesOver(s)) throw new HttpError(409, "Series is already decided");
    const last = s.games[s.games.length - 1];
    if (last && !last.winnerTeamId) throw new HttpError(409, `Game ${last.number} has no winner yet`);
    if (s.games.length >= s.bestOf) throw new HttpError(409, "All games have been played");
    if (blueTeamId && blueTeamId !== s.teamAId && blueTeamId !== s.teamBId) throw new HttpError(400, "blueTeamId must be one of the series teams");
    s.games.push(createNextGame(s, blueTeamId));
    return store.saveSeries(s);
  });

  const gameOf = (s: Series, n: string) => {
    const g = s.games.find((x) => x.number === Number(n));
    if (!g) throw new HttpError(404, `Game ${n} not found`);
    return g;
  };

  app.post<{ Params: { id: string; n: string } }>("/api/series/:id/games/:n/actions", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const g = gameOf(s, req.params.n);
    if (g.winnerTeamId) throw new HttpError(409, "Game is finished");
    const body = parse(z.object({ championId: z.string(), role: RoleZ.optional() }), req.body);
    if (body.championId && !champIds.has(body.championId)) throw new HttpError(400, `Unknown champion ${body.championId}`);
    const updated = applyAction(s, g, body);
    s.games = s.games.map((x) => (x.number === g.number ? updated : x));
    return store.saveSeries(s);
  });
  app.post<{ Params: { id: string; n: string } }>("/api/series/:id/games/:n/undo", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const g = gameOf(s, req.params.n);
    if (g.winnerTeamId) throw new HttpError(409, "Game is finished; clear the winner first");
    if (s.games[s.games.length - 1]!.number !== g.number) throw new HttpError(409, "Only the latest game can be edited");
    s.games = s.games.map((x) => (x.number === g.number ? undoAction(g) : x));
    return store.saveSeries(s);
  });
  app.post<{ Params: { id: string; n: string } }>("/api/series/:id/games/:n/winner", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const g = gameOf(s, req.params.n);
    const { teamId } = parse(z.object({ teamId: z.string().nullable() }), req.body);
    if (teamId && teamId !== s.teamAId && teamId !== s.teamBId) throw new HttpError(400, "Winner must be a series team");
    if (teamId && !isDraftComplete(g)) throw new HttpError(409, "Finish the draft before recording a winner");
    if (!teamId && s.games[s.games.length - 1]!.number !== g.number) throw new HttpError(409, "Only the latest game's result can be cleared");
    s.games = s.games.map((x) => (x.number === g.number ? { ...x, winnerTeamId: teamId ?? undefined } : x));
    return store.saveSeries(s);
  });

  // ---------- analysis ----------
  app.post<{ Params: { id: string } }>("/api/series/:id/recommend", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const { weights, limit } = parse(z.object({ weights: WeightsZ, limit: z.number().int().min(1).max(40).default(12) }), req.body ?? {});
    const g = s.games[s.games.length - 1];
    if (!g || g.winnerTeamId || isDraftComplete(g)) throw new HttpError(409, "No draft in progress");
    return { gameNumber: g.number, recommendations: recommend(buildContext(s, g, seriesTeams(s), mergeWeights(weights)), limit) };
  });

  app.get<{ Params: { id: string } }>("/api/series/:id/forecast", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const g = s.games[s.games.length - 1];
    if (!g || g.winnerTeamId || isDraftComplete(g)) throw new HttpError(409, "No draft in progress");
    const f = deps.pro?.forecast(s, g, seriesTeams(s), [...champIds]);
    if (!f) throw new HttpError(503, "Draft model not available: run npm run pro:backtest");
    return f;
  });

  app.post<{ Params: { id: string } }>("/api/series/:id/simulate", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const { weights, iterations, seed } = parse(
      z.object({ weights: WeightsZ, iterations: z.number().int().min(20).max(2000).default(300), seed: z.number().int().default(9) }),
      req.body ?? {},
    );
    if (isSeriesOver(s)) throw new HttpError(409, "Series is already decided");
    return simulateSeries(s, seriesTeams(s), mergeWeights(weights), [...champIds], { iterations, seed });
  });

  app.get<{ Params: { id: string }; Querystring: { team?: string; game?: string; p?: string } }>("/api/series/:id/scout", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const teamId = req.query.team ?? s.teamBId;
    if (teamId !== s.teamAId && teamId !== s.teamBId) throw new HttpError(400, "team must be one of the series teams");
    const last = s.games[s.games.length - 1];
    const gameNumber = req.query.game ? Number(req.query.game) : last && !last.winnerTeamId ? last.number : s.games.length + 1;
    return scoutTeam(s, getTeamOr404(teamId), gameNumber, req.query.p ? Number(req.query.p) : 0.5);
  });

  /** Objective-setup tendencies of both series teams, when the local GRID data has them. */
  const seriesMacro = (s: Series) => {
    if (!setups?.status().available) return null;
    return seriesTeams(s).map((t) => ({ teamId: t.id, teamName: t.name, setup: setups.summary(t.name) }));
  };
  app.get<{ Params: { id: string } }>("/api/series/:id/setups", async (req) => {
    const s = getSeriesOr404(req.params.id);
    const teams = seriesMacro(s);
    return teams ? { available: true, teams } : { available: false, teams: [] };
  });

  app.get<{ Params: { id: string } }>("/api/series/:id/brief", async (req, reply) => {
    const b = store.latestBrief(req.params.id) as { packet?: { objectiveSetups?: unknown } } | null;
    // A brief written with setup findings carries GRID-derived content.
    if (b?.packet?.objectiveSetups && !access.gridAllowed(req)) return reply.status(401).send({ error: "This brief includes objective-setup findings; access token required", needsAccess: true });
    return b;
  });
  app.post<{ Params: { id: string } }>("/api/series/:id/brief", async (req) => {
    const s = getSeriesOr404(req.params.id);
    if (isSeriesOver(s)) throw new HttpError(409, "Series is already decided");
    const { weights, withSimulation } = parse(z.object({ weights: WeightsZ, withSimulation: z.boolean().default(true) }), req.body ?? {});
    const w = mergeWeights(weights);
    const teams = seriesTeams(s);
    const sim = withSimulation ? simulateSeries(s, teams, w, [...champIds], { iterations: 150 }) : undefined;
    const macro = access.gridAllowed(req) ? seriesMacro(s) : null;
    const packet = buildPacket(s, teams, catalog.champions, w, sim, macro ?? undefined);
    const brief = await generateBrief(packet, deps.ai);
    store.saveBrief(s.id, brief.gameNumber, { ...brief, packet });
    return { ...brief, packet };
  });

  // ---------- real teams from public pro data ----------
  app.get("/api/pro/status", async () => deps.pro?.status() ?? { available: false });
  app.get<{ Querystring: { team?: string } }>("/api/pro/ledger", async (req) => {
    const l = deps.pro?.ledger(req.query.team ?? "Cloud9");
    if (!l) throw new HttpError(503, "Pro data not available");
    return l;
  });
  app.get("/api/pro/records", async () => {
    const r = deps.pro?.records();
    if (!r) throw new HttpError(503, "Pro records not built: run npm run pro:strength");
    return r;
  });
  app.get<{ Querystring: { q?: string } }>("/api/pro/teams", async (req) => deps.pro?.search(req.query.q ?? "") ?? []);
  app.post("/api/pro/import", async (req, reply) => {
    const { name } = parse(z.object({ name: z.string().min(1).max(80) }), req.body);
    const team = deps.pro?.team(name);
    if (!team) throw new HttpError(404, `No pro games found for ${name}`);
    // Keep only champions this Data Dragon version knows (a brand-new champion can lag behind).
    const dropped: string[] = [];
    for (const p of team.players)
      p.pool = p.pool.filter((e) => (champIds.has(e.championId) ? true : (dropped.push(e.championId), false)));
    const existed = !!store.getTeam(team.id);
    store.saveTeam(team);
    return reply.status(existed ? 200 : 201).send({ team, dropped: [...new Set(dropped)], updated: existed });
  });

  // ---------- objective setups (local GRID data) ----------
  const setups = deps.setups;
  const needSetups = () => {
    const st = setups?.status();
    if (!setups || !st?.available) throw new HttpError(503, (st && "reason" in st ? st.reason : "Objective-setup data is not configured.") as string);
    return setups;
  };
  const KindZ = z.enum(["grubs", "dragon", "herald", "atakhan", "baron", "elder"]);
  app.get("/api/setups/status", async () => setups?.status() ?? { available: false, reason: "Objective-setup data is not configured.", howTo: [] });
  app.get("/api/setups/teams", async () => needSetups().teams());
  app.get<{ Params: { id: string } }>("/api/setups/teams/:id", async (req) => {
    const t = needSetups().team(req.params.id);
    if (!t) throw new HttpError(404, `No setup data for team ${req.params.id}`);
    return t;
  });
  app.get<{ Params: { id: string; index: string } }>("/api/setups/teams/:id/instances/:index", async (req) => {
    const i = Number(req.params.index);
    if (!Number.isInteger(i) || i < 0) throw new HttpError(400, "index must be a non-negative integer");
    const inst = needSetups().instance(req.params.id, i);
    if (!inst) throw new HttpError(404, "Objective instance not found");
    return inst;
  });
  app.get<{ Params: { id: string }; Querystring: { kind?: string; gold?: string } }>("/api/setups/teams/:id/counter", async (req) => {
    const kind = parse(KindZ, req.query.kind ?? "dragon");
    const gold = parse(z.enum(["all", "ahead", "even", "behind"]), req.query.gold ?? "all");
    const c = needSetups().counter(req.params.id, kind, gold);
    if (c === null) throw new HttpError(503, "Counter-setup table missing: rerun npm run grid:setups");
    if (!c) throw new HttpError(404, `No setup data for team ${req.params.id}`);
    return c;
  });
  app.get<{ Params: { id: string }; Querystring: { kind?: string; moment?: string } }>("/api/setups/teams/:id/formation", async (req) => {
    const kind = parse(KindZ, req.query.kind ?? "dragon");
    const moment = parse(z.enum(["spawn", "play"]), req.query.moment ?? "play");
    const f = needSetups().formation(req.params.id, kind, moment);
    if (!f) throw new HttpError(404, `No setup data for team ${req.params.id}`);
    return f;
  });

  // ---------- static web app (production) ----------
  if (deps.webDist && fs.existsSync(path.join(deps.webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: deps.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.status(404).send({ error: "Not found" });
      return reply.sendFile("index.html");
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: "Not found" }));
  }

  return app;
}
