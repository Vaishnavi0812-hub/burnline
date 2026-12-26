/**
 * Minimal, polite Leaguepedia Cargo API client.
 * - Data: Leaguepedia (lol.fandom.com), CC BY-SA 3.0. Attribution is kept in the compiled dataset.
 * - Rate limits: Leaguepedia asks heavy users to log in with a Bot Password. Set LEAGUEPEDIA_BOT_USER /
 *   LEAGUEPEDIA_BOT_PASSWORD to do so; otherwise we query logged-out with a delay and exponential backoff.
 * - Every page of results is cached on disk so re-runs never re-query the wiki.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const API = "https://lol.fandom.com/api.php";
const UA = "BurnlineHackathon/0.2 (Fearless draft analytics; open source)";

export class LeaguepediaClient {
  private cookies = new Map<string, string>();
  constructor(private cacheDir: string, private delayMs = 3000) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  private cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  private storeCookies(res: Response) {
    const raw = res.headers.getSetCookie?.() ?? [];
    for (const c of raw) {
      const [kv] = c.split(";");
      const i = kv!.indexOf("=");
      this.cookies.set(kv!.slice(0, i).trim(), kv!.slice(i + 1).trim());
    }
  }

  async login(user: string, password: string) {
    const t = await fetch(`${API}?action=query&meta=tokens&type=login&format=json`, { headers: { "user-agent": UA } });
    this.storeCookies(t);
    const token = ((await t.json()) as { query: { tokens: { logintoken: string } } }).query.tokens.logintoken;
    const body = new URLSearchParams({ action: "login", lgname: user, lgpassword: password, lgtoken: token, format: "json" });
    const r = await fetch(API, { method: "POST", body, headers: { "user-agent": UA, cookie: this.cookieHeader(), "content-type": "application/x-www-form-urlencoded" } });
    this.storeCookies(r);
    const j = (await r.json()) as { login: { result: string; reason?: string } };
    if (j.login.result !== "Success") throw new Error(`Leaguepedia login failed: ${j.login.reason ?? j.login.result}`);
  }

  /** Run one cargoquery page (cached). */
  async page(params: Record<string, string>, offset: number): Promise<Array<Record<string, string>>> {
    const p = { action: "cargoquery", format: "json", limit: "500", offset: String(offset), ...params };
    const key = crypto.createHash("sha1").update(JSON.stringify(p)).digest("hex").slice(0, 16);
    const file = path.join(this.cacheDir, `${key}.json`);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
    for (let attempt = 0; attempt < 7; attempt++) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? this.delayMs : this.delayMs * 2 ** attempt));
      const res = await fetch(`${API}?${new URLSearchParams(p)}`, { headers: { "user-agent": UA, cookie: this.cookieHeader() } });
      const text = await res.text();
      let json: { cargoquery?: Array<{ title: Record<string, string> }>; error?: { code: string; info: string } };
      try {
        json = JSON.parse(text);
      } catch {
        process.stderr.write(`  non-JSON response (HTTP ${res.status}), retrying\n`);
        continue;
      }
      if (json.error) {
        if (/ratelimit/i.test(json.error.code + json.error.info)) {
          process.stderr.write(`  rate limited, backing off (attempt ${attempt + 1})\n`);
          continue;
        }
        throw new Error(`Cargo error: ${json.error.code}: ${json.error.info}`);
      }
      const rows = (json.cargoquery ?? []).map((r) => r.title);
      fs.writeFileSync(file, JSON.stringify(rows));
      return rows;
    }
    throw new Error("Leaguepedia: too many retries (rate limited). Configure a Bot Password and re-run; cached pages are kept.");
  }

  /** Fetch all pages for a query. */
  async all(params: Record<string, string>, label: string) {
    const out: Array<Record<string, string>> = [];
    for (let offset = 0; ; offset += 500) {
      const rows = await this.page(params, offset);
      out.push(...rows);
      process.stdout.write(`  ${label}: ${out.length} rows\r`);
      if (rows.length < 500) break;
    }
    process.stdout.write(`  ${label}: ${out.length} rows\n`);
    return out;
  }
}
