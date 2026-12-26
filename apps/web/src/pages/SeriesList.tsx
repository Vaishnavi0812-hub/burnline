import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { seriesScore, type Series } from "@burnline/engine";
import { api } from "../lib/api";
import { useApp, useLoad } from "../lib/store";
import { ErrorBox, Modal, Skeleton, Spinner } from "../components/ui";

export default function SeriesList() {
  const { toast } = useApp();
  const nav = useNavigate();
  const series = useLoad(() => api.seriesList(), []);
  const teams = useLoad(() => api.teams(), []);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", teamAId: "", teamBId: "", bestOf: 5 as 1 | 3 | 5, fearless: "hard" as Series["fearless"] });
  const [busy, setBusy] = useState(false);
  const teamName = (id: string) => teams.data?.find((t) => t.id === id)?.name ?? "Unknown team";

  const create = async () => {
    setBusy(true);
    try {
      const s = await api.createSeries({ ...form, name: form.name.trim() || undefined });
      toast("ok", "Series created");
      nav(`/series/${s.id}`);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s: Series) => {
    if (!confirm(`Delete "${s.name}"? This cannot be undone.`)) return;
    try {
      await api.deleteSeries(s.id);
      series.setData((d) => d?.filter((x) => x.id !== s.id) ?? null);
      toast("ok", "Series deleted");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  return (
    <div>
      <div className="row between" style={{ marginBottom: 20 }}>
        <div>
          <div className="eyebrow">War room</div>
          <h1 className="display" style={{ margin: "4px 0 0", fontSize: 32 }}>Series</h1>
        </div>
        <button
          className="btn primary"
          onClick={() => {
            const t = teams.data ?? [];
            setForm((f) => ({ ...f, teamAId: f.teamAId || t[0]?.id || "", teamBId: f.teamBId || t[1]?.id || "" }));
            setOpen(true);
          }}
          disabled={!teams.data || teams.data.length < 2}
          title={teams.data && teams.data.length < 2 ? "Create at least two teams first" : undefined}
        >
          + New series
        </button>
      </div>

      {series.error && <ErrorBox message={series.error} onRetry={series.reload} />}
      {series.loading && !series.data && (
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(320px,1fr))" }}>
          <Skeleton /> <Skeleton /> <Skeleton />
        </div>
      )}
      {series.data && series.data.length === 0 && (
        <div className="empty">
          <h3>No series yet</h3>
          <p>Create a series between two teams to start drafting.</p>
        </div>
      )}
      {series.data && series.data.length > 0 && (
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(340px,1fr))" }}>
          {series.data.map((s, i) => {
            const sc = seriesScore(s);
            const live = s.games.length > 0 && !s.games[s.games.length - 1]!.winnerTeamId;
            return (
              <motion.div key={s.id} className="card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                <div className="row between" style={{ marginBottom: 10 }}>
                  <span className="eyebrow">
                    Bo{s.bestOf} · {s.fearless === "off" ? "standard" : `${s.fearless} fearless`}
                  </span>
                  {live ? <span className="pill sky"><span className="dot" style={{ background: "var(--sky)" }} />Drafting G{s.games.length}</span> : <span className="pill">{s.games.length} games</span>}
                </div>
                <Link to={`/series/${s.id}`} style={{ display: "block" }}>
                  <div className="row between">
                    <span className="team-name" style={{ fontSize: 17 }}>{teamName(s.teamAId)}</span>
                    <span className="display mono" style={{ fontSize: 22, fontWeight: 700 }}>
                      {sc[s.teamAId] ?? 0} – {sc[s.teamBId] ?? 0}
                    </span>
                    <span className="team-name" style={{ fontSize: 17 }}>{teamName(s.teamBId)}</span>
                  </div>
                  <div className="dim" style={{ fontSize: 12, marginTop: 8 }}>{s.name}</div>
                </Link>
                <div className="row" style={{ marginTop: 14 }}>
                  <Link className="btn sm primary" to={`/series/${s.id}`}>Open</Link>
                  <button className="btn sm ghost danger" onClick={() => remove(s)}>Delete</button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)}>
        <h2>New series</h2>
        <p className="muted" style={{ marginTop: 0 }}>Team A is your side: recommendations and plans are computed from its perspective.</p>
        <div className="stack">
          <label className="label">
            Name (optional)
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Playoffs R1 vs Basalt" />
          </label>
          <div className="row">
            <label className="label" style={{ flex: 1 }}>
              Team A (us)
              <select className="select" value={form.teamAId} onChange={(e) => setForm({ ...form, teamAId: e.target.value })}>
                {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="label" style={{ flex: 1 }}>
              Team B (opponent)
              <select className="select" value={form.teamBId} onChange={(e) => setForm({ ...form, teamBId: e.target.value })}>
                {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          </div>
          <div className="row wrap">
            <div className="label">
              Format
              <div className="seg">
                {([1, 3, 5] as const).map((b) => (
                  <button key={b} className={form.bestOf === b ? "on" : ""} onClick={() => setForm({ ...form, bestOf: b })}>Bo{b}</button>
                ))}
              </div>
            </div>
            <div className="label">
              Draft rules
              <div className="seg">
                {(["hard", "soft", "off"] as const).map((f) => (
                  <button key={f} className={form.fearless === f ? "on" : ""} onClick={() => setForm({ ...form, fearless: f })}>
                    {f === "hard" ? "Hard Fearless" : f === "soft" ? "Soft Fearless" : "Standard"}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="dim" style={{ fontSize: 12, margin: 0 }}>
            Hard: champions picked in earlier games are unavailable to both teams. Soft: only to the team that picked them. Check your league's rulebook.
          </p>
          {form.teamAId === form.teamBId && <div className="error-box">Pick two different teams.</div>}
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" onClick={create} disabled={busy || !form.teamAId || !form.teamBId || form.teamAId === form.teamBId}>
              {busy && <Spinner />} Create series
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
