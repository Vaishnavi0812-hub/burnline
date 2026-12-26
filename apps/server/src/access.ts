/**
 * Access control for hosted deployments.
 *
 * The GRID hackathon data (and anything derived from it: setups, replays, formations,
 * counter-setups, the setup section of briefs) may be shown to judges but must not be
 * public. So:
 *   - BURNLINE_ACCESS_TOKEN set: GRID-derived endpoints (scope "grid", the default) or every
 *     API route (scope "all") need the token, sent once to POST /api/access and then kept in an
 *     HttpOnly cookie, or sent as the x-burnline-access header.
 *   - No token on a non-loopback address: GRID-derived endpoints are refused outright (fail closed),
 *     so a careless deploy can't publish licensed data.
 */
import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

export type AccessScope = "grid" | "all";
export interface AccessOptions {
  token?: string | null;
  scope?: AccessScope;
  /** True when the server listens on a non-loopback address. */
  publicHost?: boolean;
}

const COOKIE = "burnline_access";
const digest = (s: string) => crypto.createHash("sha256").update(s).digest();
const EXEMPT = new Set(["/api/health", "/api/access", "/api/champions"]);
const GRID_PATH = [/^\/api\/setups(\/|$)/, /^\/api\/series\/[^/]+\/setups(\/|$)/];

export const isLoopback = (host: string) => ["127.0.0.1", "localhost", "::1"].includes(host);

export class AccessControl {
  readonly required: boolean;
  readonly scope: AccessScope;
  private readonly hash: Buffer | null;

  constructor(private opts: AccessOptions = {}) {
    const token = opts.token?.trim() || null;
    if (token && token.length < 12) throw new Error("BURNLINE_ACCESS_TOKEN must be at least 12 characters");
    this.hash = token ? digest(token) : null;
    this.required = !!token;
    this.scope = opts.scope ?? "grid";
  }

  /** Whether this request carries the token (header or cookie). Always true when no token is configured. */
  authorized(req: FastifyRequest): boolean {
    if (!this.hash) return true;
    const header = req.headers["x-burnline-access"];
    if (typeof header === "string" && this.matches(header)) return true;
    const cookie = parseCookies(req.headers.cookie)[COOKIE];
    return !!cookie && this.matchesHash(cookie);
  }

  /** May GRID-derived data be served to this request? */
  gridAllowed(req: FastifyRequest): boolean {
    if (!this.required && this.opts.publicHost) return false;
    return this.authorized(req);
  }

  matches(token: string) {
    return !!this.hash && crypto.timingSafeEqual(digest(token), this.hash);
  }

  private matchesHash(hex: string) {
    if (!this.hash || !/^[0-9a-f]{64}$/.test(hex)) return false;
    return crypto.timingSafeEqual(Buffer.from(hex, "hex"), this.hash);
  }

  /** Cookie value: the token's SHA-256, so the token itself never sits in the browser. */
  setCookie(reply: FastifyReply, secure: boolean) {
    const v = this.hash!.toString("hex");
    reply.header("set-cookie", `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${60 * 60 * 24 * 14}${secure ? "; Secure" : ""}`);
  }

  clearCookie(reply: FastifyReply) {
    reply.header("set-cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  }

  /** null when the request may proceed, else the status and body to answer with. */
  check(req: FastifyRequest): { status: number; body: Record<string, unknown> } | null {
    const url = req.url.split("?")[0]!;
    if (!url.startsWith("/api/") || EXEMPT.has(url)) return null;
    const grid = GRID_PATH.some((r) => r.test(url));
    if (grid && !this.required && this.opts.publicHost)
      return {
        status: 403,
        body: { error: "Objective-setup data comes from the GRID hackathon data and is not served on a public address without BURNLINE_ACCESS_TOKEN." },
      };
    if ((grid || this.scope === "all") && !this.authorized(req)) return { status: 401, body: { error: "Access token required", needsAccess: true } };
    return null;
  }

  status(req: FastifyRequest) {
    return { required: this.required, scope: this.scope, authorized: this.authorized(req), gridAllowed: this.gridAllowed(req) };
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
