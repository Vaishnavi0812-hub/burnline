import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Store } from "../src/db.js";
import { AccessControl } from "../src/access.js";
import type { ChampionCatalog } from "../src/ddragon.js";

const catalog: ChampionCatalog = { version: "test", source: "cache", fetchedAt: "", champions: [] };
const TOKEN = "judges-only-token-123";
const make = (access?: AccessControl) => buildApp({ store: new Store(":memory:"), catalog, ai: { enabled: false, model: "x" }, access });

describe("access control for hosted deployments", () => {
  it("local use needs no token", async () => {
    const a = await make();
    expect((await a.inject({ url: "/api/setups/status" })).statusCode).toBe(200);
    expect((await a.inject({ url: "/api/health" })).json().access).toEqual({ required: false, scope: "grid", authorized: true, gridAllowed: true });
  });

  it("refuses GRID-derived data on a public address without a token (fail closed)", async () => {
    const a = await make(new AccessControl({ publicHost: true }));
    expect((await a.inject({ url: "/api/setups/status" })).statusCode).toBe(403);
    expect((await a.inject({ url: "/api/series/x/setups" })).statusCode).toBe(403);
    expect((await a.inject({ url: "/api/teams" })).statusCode).toBe(200);
  });

  it("grid scope: GRID routes need the token, the rest stays open", async () => {
    const a = await make(new AccessControl({ token: TOKEN, publicHost: true }));
    const denied = await a.inject({ url: "/api/setups/teams" });
    expect(denied.statusCode).toBe(401);
    expect(denied.json().needsAccess).toBe(true);
    expect((await a.inject({ url: "/api/teams" })).statusCode).toBe(200);
    expect((await a.inject({ method: "POST", url: "/api/access", payload: { token: "wrong-token-000000" } })).statusCode).toBe(401);
    const ok = await a.inject({ method: "POST", url: "/api/access", payload: { token: TOKEN } });
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers["set-cookie"]);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).not.toContain(TOKEN);
    const value = cookie.split(";")[0]!;
    expect((await a.inject({ url: "/api/setups/status", headers: { cookie: value } })).statusCode).toBe(200);
    expect((await a.inject({ url: "/api/setups/status", headers: { "x-burnline-access": TOKEN } })).statusCode).toBe(200);
    expect((await a.inject({ url: "/api/setups/status", headers: { cookie: "burnline_access=" + "0".repeat(64) } })).statusCode).toBe(401);
  });

  it("all scope: every API route except health and access needs the token", async () => {
    const a = await make(new AccessControl({ token: TOKEN, scope: "all", publicHost: true }));
    expect((await a.inject({ url: "/api/teams" })).statusCode).toBe(401);
    expect((await a.inject({ url: "/api/health" })).statusCode).toBe(200);
    expect((await a.inject({ url: "/api/teams", headers: { "x-burnline-access": TOKEN } })).statusCode).toBe(200);
  });

  it("rejects weak tokens", () => {
    expect(() => new AccessControl({ token: "short" })).toThrow(/12 characters/);
  });
});
