import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Series, Team } from "@burnline/engine";
import { DEMO_TEAMS } from "@burnline/engine";

/**
 * Small document store over SQLite (node:sqlite, no native build step).
 * Teams and series are stored as JSON documents keyed by id; the engine owns their shape.
 */
export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, doc TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS series (id TEXT PRIMARY KEY, doc TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS briefs (id INTEGER PRIMARY KEY AUTOINCREMENT, series_id TEXT NOT NULL, game_number INTEGER, doc TEXT NOT NULL, created_at TEXT NOT NULL);
    `);
  }

  listTeams(): Team[] {
    return this.db.prepare("SELECT doc FROM teams ORDER BY updated_at DESC").all().map((r) => JSON.parse(String(r.doc)));
  }
  getTeam(id: string): Team | undefined {
    const r = this.db.prepare("SELECT doc FROM teams WHERE id = ?").get(id);
    return r ? JSON.parse(String(r.doc)) : undefined;
  }
  saveTeam(t: Team) {
    this.db.prepare("INSERT INTO teams (id, doc, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at").run(t.id, JSON.stringify(t), new Date().toISOString());
    return t;
  }
  deleteTeam(id: string) {
    return Number(this.db.prepare("DELETE FROM teams WHERE id = ?").run(id).changes) > 0;
  }

  listSeries(): Series[] {
    return this.db.prepare("SELECT doc FROM series ORDER BY updated_at DESC").all().map((r) => JSON.parse(String(r.doc)));
  }
  getSeries(id: string): Series | undefined {
    const r = this.db.prepare("SELECT doc FROM series WHERE id = ?").get(id);
    return r ? JSON.parse(String(r.doc)) : undefined;
  }
  saveSeries(s: Series) {
    this.db.prepare("INSERT INTO series (id, doc, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at").run(s.id, JSON.stringify(s), new Date().toISOString());
    return s;
  }
  deleteSeries(id: string) {
    return Number(this.db.prepare("DELETE FROM series WHERE id = ?").run(id).changes) > 0;
  }
  seriesUsingTeam(teamId: string) {
    return this.listSeries().filter((s) => s.teamAId === teamId || s.teamBId === teamId);
  }

  saveBrief(seriesId: string, gameNumber: number | null, doc: unknown) {
    this.db.prepare("INSERT INTO briefs (series_id, game_number, doc, created_at) VALUES (?, ?, ?, ?)").run(seriesId, gameNumber, JSON.stringify(doc), new Date().toISOString());
  }
  latestBrief(seriesId: string) {
    const r = this.db.prepare("SELECT doc FROM briefs WHERE series_id = ? ORDER BY id DESC LIMIT 1").get(seriesId);
    return r ? JSON.parse(String(r.doc)) : null;
  }

  /** First run: add the fictional demo teams and a demo series so the product is explorable immediately. */
  seedIfEmpty() {
    const count = Number(this.db.prepare("SELECT COUNT(*) AS n FROM teams").get()?.n ?? 0);
    if (count > 0) return false;
    for (const t of DEMO_TEAMS) this.saveTeam(t);
    this.saveSeries({
      id: "demo-series",
      name: "Demo · Nimbus vs Basalt · Bo5 Hard Fearless",
      teamAId: DEMO_TEAMS[0]!.id,
      teamBId: DEMO_TEAMS[1]!.id,
      bestOf: 5,
      fearless: "hard",
      games: [],
      createdAt: new Date().toISOString(),
    });
    return true;
  }
}
