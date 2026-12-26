import { Fragment, useState } from "react";
import { motion } from "framer-motion";
import { isSeriesOver, type Series, type SimulationResult, type Team } from "@burnline/engine";
import { api } from "../lib/api";
import { useApp } from "../lib/store";
import { ChampIcon, ErrorBox, pct, Spinner, useTooltip } from "../components/ui";

/** Sequential single-hue ramp (ember) for exhaustion probability; text flips for contrast. */
function heatStyle(p: number) {
  if (p <= 0.005) return { background: "var(--surface-2)", color: "var(--text-3)" };
  const a = 0.12 + 0.78 * Math.min(1, p);
  return { background: `rgba(249, 115, 22, ${a})`, color: a > 0.55 ? "#1f0d02" : "var(--text)" };
}

export default function SeriesPlan({ series, teams }: { series: Series; teams: Team[] }) {
  const { weights, toast, championById } = useApp();
  const [iterations, setIterations] = useState(300);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { bind, node } = useTooltip();
  const us = teams.find((t) => t.id === series.teamAId)!;
  const them = teams.find((t) => t.id === series.teamBId)!;
  const over = isSeriesOver(series);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.simulate(series.id, weights, iterations));
    } catch (e) {
      setError((e as Error).message);
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const games = result ? Object.keys(result.gamePlayed).map(Number).sort((a, b) => a - b) : [];
  const expectedGames = result ? Object.values(result.gamePlayed).reduce((s, v) => s + v, 0) : 0;
  const topRisk = result?.risks.find((r) => r.stolen > 0);

  return (
    <div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row between wrap">
          <div>
            <h3 className="display" style={{ margin: 0 }}>Series simulation</h3>
            <p className="muted" style={{ margin: "4px 0 0", maxWidth: 720 }}>
              Plays the rest of the series many times. Both teams draft with the Burnline model plus noise. Game results follow your win-chance setting, shifted by the comfort gap between the two drafts. It shows pool erosion under Fearless; it does not predict match results.
            </p>
          </div>
          <div className="row">
            <div className="seg" aria-label="Iterations">
              {[150, 300, 800].map((n) => (
                <button key={n} className={iterations === n ? "on" : ""} onClick={() => setIterations(n)}>{n}×</button>
              ))}
            </div>
            <button className="btn primary" onClick={run} disabled={busy || over}>
              {busy ? <Spinner /> : "▶"} {result ? "Re-run" : "Run simulation"}
            </button>
          </div>
        </div>
      </div>

      {over && <div className="note-box">The series is decided, so there is nothing left to simulate.</div>}
      {error && <ErrorBox message={error} onRetry={run} />}
      {!result && !busy && !over && !error && (
        <div className="empty">
          <h3>No simulation yet</h3>
          <p>Run it before game one to plan pool allocation, and again between games as champions burn.</p>
        </div>
      )}
      {busy && !result && <div className="empty"><Spinner /><p>Simulating {iterations} series…</p></div>}

      {result && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: busy ? 0.5 : 1 }}>
          <div className="kpis">
            <div className="kpi">
              <div className="v">{pct(result.teamAWinRate)}</div>
              <div className="l">{us.name} series win rate in the model</div>
            </div>
            <div className="kpi">
              <div className="v">{expectedGames.toFixed(2)}</div>
              <div className="l">Expected games in the series</div>
            </div>
            <div className="kpi">
              <div className="v">{pct(result.gamePlayed[series.bestOf] ?? 0)}</div>
              <div className="l">Chance game {series.bestOf} is played</div>
            </div>
            <div className="kpi">
              <div className="v" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {topRisk ? <><ChampIcon id={topRisk.championId} size={32} />{pct(topRisk.stolen)}</> : "—"}
              </div>
              <div className="l">{topRisk ? `Top steal risk: ${topRisk.playerHandle}'s pick` : "No steal risk detected"}</div>
            </div>
          </div>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.25fr) minmax(0,1fr)", marginBottom: 16 }}>
            <div className="card">
              <div className="card-title">
                <h3>Pool exhaustion by game</h3>
                <span className="dim" style={{ fontSize: 12 }}>P(player starts the game with no B-tier-or-better pick left)</span>
              </div>
              <table className="heat">
                <thead>
                  <tr>
                    <th />
                    {games.map((g) => <th key={g} style={{ textAlign: "center" }}>G{g}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[us, them].map((t) => (
                    <Fragment key={t.id}>
                      <tr>
                        <th colSpan={games.length + 1} style={{ paddingTop: 10, color: t.id === us.id ? "#93c5fd" : "#fdba74" }}>{t.name}</th>
                      </tr>
                      {result.players.filter((p) => p.teamId === t.id).map((p) => (
                        <tr key={p.playerId}>
                          <td className="who"><span className="mono dim" style={{ fontSize: 11 }}>{p.role.slice(0, 3)}</span> {p.handle}</td>
                          {games.map((g) => {
                            const v = p.exhaustion[g] ?? 0;
                            return (
                              <td key={g} className="cell" style={heatStyle(v)} {...bind(<><strong>{p.handle}</strong>, game {g}<br />{pct(v, 1)} chance of no comfort pick left<br />Avg comfort played: {(p.comfort[g] ?? 0).toFixed(2)}</>)}>
                                {v > 0.005 ? pct(v) : "·"}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="stack" style={{ gap: 16 }}>
              <div className="card">
                <div className="card-title"><h3>Draft comfort by game</h3></div>
                <ComfortBars result={result} games={games} usId={us.id} themId={them.id} usName={us.tag} themName={them.tag} bind={bind} />
              </div>
              <div className="card">
                <div className="card-title"><h3>Chance each game is played</h3></div>
                {games.map((g) => (
                  <div className="bar-row" key={g} style={{ gridTemplateColumns: "40px 1fr 52px" }} {...bind(<>Game {g}: played in {pct(result.gamePlayed[g] ?? 0, 1)} of simulations</>)}>
                    <span className="mono dim">G{g}</span>
                    <div className="bar-track"><div className="bar-fill" style={{ width: pct(result.gamePlayed[g] ?? 0), background: "var(--sky)" }} /></div>
                    <span className="mono" style={{ textAlign: "right" }}>{pct(result.gamePlayed[g] ?? 0)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
            <div className="card">
              <div className="card-title">
                <h3>Steal risk on our comfort picks</h3>
                <span className="dim" style={{ fontSize: 12 }}>hard Fearless: an opponent pick burns it for us</span>
              </div>
              {result.risks.length === 0 && <p className="muted">No comfort picks tracked.</p>}
              {result.risks.slice(0, 10).map((r) => (
                <div className="bar-row" key={r.championId} {...bind(<><strong>{r.playerHandle}</strong> ({r.role})<br />Stolen before we play it: {pct(r.stolen, 1)}<br />We play it: {pct(r.used, 1)}{r.meanGame ? ` (avg game ${r.meanGame.toFixed(1)})` : ""}</>)}>
                  <span className="row" style={{ gap: 8, minWidth: 0 }}>
                    <ChampIcon id={r.championId} size={24} />
                    <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{championById.get(r.championId)?.name ?? r.championId} <span className="dim" style={{ fontSize: 11 }}>{r.playerHandle}</span></span>
                  </span>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: pct(r.used), background: "var(--series-us)", borderRadius: "0 3px 3px 0" }} />
                    <div className="bar-fill" style={{ left: `calc(${pct(r.used)} + 2px)`, width: pct(r.stolen), background: "var(--series-them)", borderRadius: "0 3px 3px 0" }} />
                  </div>
                  <span className="mono" style={{ textAlign: "right", color: r.stolen > 0.25 ? "var(--ember)" : undefined }}>{pct(r.stolen)}</span>
                </div>
              ))}
              <div className="legend" style={{ marginTop: 10 }}>
                <span><span className="sw" style={{ background: "var(--series-us)" }} />we play it</span>
                <span><span className="sw" style={{ background: "var(--series-them)" }} />opponent takes it first (number shown)</span>
              </div>
            </div>
            <div className="card">
              <div className="card-title"><h3>{us.name}: most likely champions per game</h3></div>
              <table className="data">
                <thead>
                  <tr><th>Player</th>{games.map((g) => <th key={g}>G{g}</th>)}</tr>
                </thead>
                <tbody>
                  {result.players.filter((p) => p.teamId === us.id).map((p) => (
                    <tr key={p.playerId}>
                      <td><span className="mono dim" style={{ fontSize: 11 }}>{p.role.slice(0, 3)}</span> {p.handle}</td>
                      {games.map((g) => (
                        <td key={g}>
                          <div className="row" style={{ gap: 3 }}>
                            {(p.likely[g] ?? []).slice(0, 2).map((l) => (
                              <span key={l.championId} {...bind(<>{championById.get(l.championId)?.name ?? l.championId}: {pct(l.p, 1)} of sims</>)} style={{ opacity: 0.45 + 0.55 * Math.min(1, l.p * 2) }}>
                                <ChampIcon id={l.championId} size={24} />
                              </span>
                            ))}
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="dim" style={{ fontSize: 12 }}>{result.iterations} iterations · seed {result.seed} · computed in {result.elapsedMs} ms</p>
        </motion.div>
      )}
      {node}
    </div>
  );
}

function ComfortBars({ result, games, usId, themId, usName, themName, bind }: { result: SimulationResult; games: number[]; usId: string; themId: string; usName: string; themName: string; bind: ReturnType<typeof useTooltip>["bind"] }) {
  const H = 130;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 18, height: H + 22, paddingTop: 4 }}>
        {games.map((g) => {
          const a = result.teamComfort[usId]?.[g] ?? 0;
          const b = result.teamComfort[themId]?.[g] ?? 0;
          return (
            <div key={g} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center" }} {...bind(<>Game {g}<br />{usName}: {a.toFixed(2)} avg comfort<br />{themName}: {b.toFixed(2)} avg comfort</>)}>
              <div className="mono dim" style={{ fontSize: 10, marginBottom: 2 }}>{a.toFixed(2)} · {b.toFixed(2)}</div>
              <div style={{ display: "flex", gap: 2, alignItems: "flex-end", height: H, width: "100%", justifyContent: "center" }}>
                <motion.div initial={{ height: 0 }} animate={{ height: a * H }} style={{ width: "38%", maxWidth: 26, background: "var(--series-us)", borderRadius: "4px 4px 0 0" }} />
                <motion.div initial={{ height: 0 }} animate={{ height: b * H }} style={{ width: "38%", maxWidth: 26, background: "var(--series-them)", borderRadius: "4px 4px 0 0" }} />
              </div>
              <span className="mono dim" style={{ fontSize: 11, marginTop: 4 }}>G{g}</span>
            </div>
          );
        })}
      </div>
      <div className="legend">
        <span><span className="sw" style={{ background: "var(--series-us)" }} />{usName}</span>
        <span><span className="sw" style={{ background: "var(--series-them)" }} />{themName}</span>
        <span className="dim">1.0 = every player on an S-tier pick</span>
      </div>
    </div>
  );
}
