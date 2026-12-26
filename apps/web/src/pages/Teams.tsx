import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { api } from "../lib/api";
import { useLoad } from "../lib/store";
import { ChampIcon, ErrorBox, Skeleton } from "../components/ui";

export default function Teams() {
  const teams = useLoad(() => api.teams(), []);
  return (
    <div>
      <div className="row between" style={{ marginBottom: 20 }}>
        <div>
          <div className="eyebrow">Rosters & champion pools</div>
          <h1 className="display" style={{ margin: "4px 0 0", fontSize: 32 }}>Teams</h1>
        </div>
        <Link to="/teams/new" className="btn primary">+ New team</Link>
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
                {t.source === "demo" ? <span className="pill demo">fictional demo</span> : <span className="pill">{t.source}</span>}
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
    </div>
  );
}
