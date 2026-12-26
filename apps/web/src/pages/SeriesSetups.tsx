import { Link } from "react-router-dom";
import type { Series } from "@burnline/engine";
import { api } from "../lib/api";
import { useLoad } from "../lib/store";
import { ErrorBox, Skeleton } from "../components/ui";
import { KIND_NAME } from "../components/SetupReplay";

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Both series teams' objective-setup tendencies, from the local GRID data. */
export default function SeriesSetups({ series }: { series: Series }) {
  const { data, error, loading, reload } = useLoad(() => api.seriesSetups(series.id), [series.id]);
  if (loading) return <Skeleton h={300} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data?.available)
    return (
      <div className="empty">
        <h3>Objective-setup data is not built on this machine</h3>
        <p className="muted">It comes from the official GRID hackathon data, which stays local. See the Setups page for the two build commands.</p>
        <Link className="btn" to="/setups">Open Setups</Link>
      </div>
    );
  return (
    <div className="series-setups">
      {data.teams.map((t) => (
        <section key={t.teamId} className="card">
          <div className="card-title">
            <h3>{t.teamName}</h3>
            {t.setup && (
              <Link className="btn sm" to={`/setups?team=${t.setup.setupTeamId}`}>
                Full setup scouting →
              </Link>
            )}
          </div>
          {!t.setup ? (
            <p className="dim">No GRID games found for this team. The GRID data covers LCK, LEC, LTA and LCS, 2025–2026.</p>
          ) : (
            <>
              <p className="dim small">
                Matched to GRID team <b>{t.setup.name}</b> · {t.setup.games} games
              </p>
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Objective</th>
                    <th>Spawns</th>
                    <th>Taken</th>
                    <th>Ready at spawn</th>
                    <th>Conceded</th>
                    <th>Execution</th>
                  </tr>
                </thead>
                <tbody>
                  {t.setup.kinds.map((k) => (
                    <tr key={k.kind} className={k.n < 20 ? "small-n" : undefined} title={k.n < 20 ? "Fewer than 20 spawns: too few to read as a tendency" : undefined}>
                      <td>{KIND_NAME[k.kind]}</td>
                      <td className="mono dim">{k.n}</td>
                      <td className="mono">
                        {pct(k.takeRate)} <span className="dim">/ {pct(k.leagueTakeRate)}</span>
                      </td>
                      <td className="mono">
                        {pct(k.readyRate)} <span className="dim">/ {pct(k.leagueReadyRate)}</span>
                      </td>
                      <td className="mono">{pct(k.concedeRate)}</td>
                      <td className={`mono ${k.n < 20 ? "" : k.execution > 0.03 ? "good" : k.execution < -0.03 ? "bad" : ""}`}>
                        {k.execution >= 0 ? "+" : "−"}
                        {Math.abs(k.execution * 100).toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="dim small">Team / league. Execution: objectives taken minus expected control at the spawn, in points. Faded rows have under 20 spawns.</p>
              <ul className="findings" style={{ marginTop: 12 }}>
                {t.setup.findings.length === 0 && <li className="dim">No tendency differs from the league by more than noise.</li>}
                {t.setup.findings.map((f, i) => (
                  <li key={i}>
                    <span className={`fz ${f.z > 0 ? "up" : "down"}`}>{f.z > 0 ? "▲" : "▼"}</span>
                    <span>{f.text}</span>
                    <span className="dim mono small">n={f.n} · z={f.z.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ))}
    </div>
  );
}
