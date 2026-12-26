import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { api } from "../lib/api";
import { useApp, useLoad } from "../lib/store";
import { ChampIcon, ErrorBox, Modal, Skeleton, Spinner } from "../components/ui";

export default function Teams() {
  const teams = useLoad(() => api.teams(), []);
  const [importOpen, setImportOpen] = useState(false);
  return (
    <div>
      <div className="row between" style={{ marginBottom: 20 }}>
        <div>
          <div className="eyebrow">Rosters & champion pools</div>
          <h1 className="display" style={{ margin: "4px 0 0", fontSize: 32 }}>Teams</h1>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setImportOpen(true)}>Import a pro team</button>
          <Link to="/teams/new" className="btn primary">+ New team</Link>
        </div>
      </div>
      {teams.error && <ErrorBox message={teams.error} onRetry={teams.reload} />}
      {teams.loading && !teams.data && <div className="team-list"><Skeleton h={180} /><Skeleton h={180} /></div>}
      {teams.data?.length === 0 && (
        <div className="empty"><h3>No teams</h3><p>Create your roster, then the opponents you are preparing for.</p></div>
      )}
      <div className="team-list">
        {teams.data?.map((t, i) => (
          <motion.div key={t.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <Link to={`/teams/${t.id}`} className="card" style={{ display: "block" }}>
              <div className="row between">
                <div className="row">
                  <span className="team-tag us" style={{ width: 40, height: 40 }}>{t.tag}</span>
                  <div>
                    <div className="team-name" style={{ fontSize: 17 }}>{t.name}</div>
                    <div className="dim" style={{ fontSize: 12 }}>{t.players.reduce((n, p) => n + p.pool.length, 0)} pool entries</div>
                  </div>
                </div>
                {t.source === "demo" ? <span className="pill demo">fictional demo</span> : <span className="pill">{t.source === "leaguepedia" ? "real · Leaguepedia" : t.source}</span>}
              </div>
              <div className="stack" style={{ marginTop: 14, gap: 6 }}>
                {t.players.map((p) => (
                  <div key={p.id} className="row" style={{ gap: 6 }}>
                    <span className="mono dim" style={{ width: 34, fontSize: 10.5 }}>{p.role.slice(0, 3)}</span>
                    <span style={{ width: 70, fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis" }}>{p.handle}</span>
                    {p.pool.slice(0, 6).map((e) => <ChampIcon key={e.championId} id={e.championId} size={20} />)}
                    {p.pool.length > 6 && <span className="dim" style={{ fontSize: 11 }}>+{p.pool.length - 6}</span>}
                  </div>
                ))}
              </div>
            </Link>
          </motion.div>
        ))}
      </div>
      <ProImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}

/** Build a real roster and champion pools from public pro games (Leaguepedia, CC BY-SA 3.0). */
function ProImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.proTeams>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const h = setTimeout(() => api.proTeams(q).then(setResults, (e: Error) => setError(e.message)), 180);
    return () => clearTimeout(h);
  }, [q, open]);
  const run = async (name: string) => {
    setBusy(name);
    try {
      const r = await api.proImport(name);
      toast("ok", `${r.updated ? "Updated" : "Imported"} ${r.team.name} from pro data${r.dropped.length ? ` (skipped ${r.dropped.join(", ")}: not in this Data Dragon version)` : ""}`);
      onClose();
      nav(`/teams/${r.team.id}`);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal open={open} onClose={onClose}>
      <h2>Import a pro team</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Roster = most frequent player per role in the team's last 15 games. Pools = each player's champions over the past 12 months of pro games in that role, with tiers from games played and win rate. Source: Leaguepedia, 2025–2026 primary leagues and internationals (CC BY-SA 3.0).
      </p>
      <input className="input" autoFocus placeholder="Search teams, e.g. Cloud9" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%" }} aria-label="Search pro teams" />
      {error && <ErrorBox message={error} />}
      <div className="pro-results">
        {results?.length === 0 && <p className="dim">No team matches.</p>}
        {results?.map((t) => (
          <button key={t.name} className="pro-row" onClick={() => run(t.name)} disabled={busy !== null}>
            <span>
              <b>{t.name}</b>
              <span className="dim small"> · {t.leagues[0]}</span>
            </span>
            <span className="mono dim small">
              {t.games} games · {t.wins}W · last {t.lastPlayed.slice(0, 10)}
            </span>
            {busy === t.name && <Spinner />}
          </button>
        ))}
      </div>
    </Modal>
  );
}
