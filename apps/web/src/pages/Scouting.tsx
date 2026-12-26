import { useState } from "react";
import { motion } from "framer-motion";
import type { Series, Team } from "@burnline/engine";
import { api } from "../lib/api";
import { useApp, useLoad } from "../lib/store";
import { ChampIcon, ErrorBox, pct, Skeleton } from "../components/ui";

function tierOf(v: number) {
  return v >= 0.9 ? "S" : v >= 0.72 ? "A" : v >= 0.54 ? "B" : "C";
}

export default function Scouting({ series, teams }: { series: Series; teams: Team[] }) {
  const { weights, championById } = useApp();
  const [teamId, setTeamId] = useState(series.teamBId);
  const team = teams.find((t) => t.id === teamId)!;
  const isUs = teamId === series.teamAId;
  const sc = useLoad(() => api.scout(series.id, teamId, weights.winProbability), [series, teamId, weights.winProbability]);
  const decided = series.games.filter((g) => g.winnerTeamId).length;
  const gamesLeft = series.bestOf - decided;
  const name = (id: string) => championById.get(id)?.name ?? id;

  return (
    <div>
      <div className="row between wrap" style={{ marginBottom: 16 }}>
        <div>
          <h3 className="display" style={{ margin: 0 }}>{isUs ? "Our exposure" : "Opponent scouting"}: {team.name}</h3>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Pool state entering game {sc.data?.gameNumber ?? "…"} · {gamesLeft} game{gamesLeft === 1 ? "" : "s"} left at most
          </p>
        </div>
        <div className="row">
          {sc.data && Object.entries(sc.data.dataSources).map(([k, v]) => (
            <span key={k} className={`pill ${k === "demo" ? "demo" : ""}`} title="Where this team's pool data came from">{k === "demo" ? "fictional demo data" : `${k} data`} · {v}</span>
          ))}
          <div className="seg">
            <button className={!isUs ? "on" : ""} onClick={() => setTeamId(series.teamBId)}>Opponent</button>
            <button className={isUs ? "on" : ""} onClick={() => setTeamId(series.teamAId)}>Us</button>
          </div>
        </div>
      </div>

      {sc.error && <ErrorBox message={sc.error} onRetry={sc.reload} />}
      {sc.loading && !sc.data && <div className="player-cards">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={260} />)}</div>}

      {sc.data && (
        <>
          <div className="player-cards" style={{ marginBottom: 16 }}>
            {sc.data.players.map((p, i) => {
              const short = p.runway < 0;
              return (
                <motion.div key={p.playerId} className="pcard" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                  <div className="h">
                    <span className="n">{p.handle}</span>
                    <span className="eyebrow">{p.role}</span>
                  </div>
                  <div>
                    <div className="row between" style={{ fontSize: 12, marginBottom: 4 }}>
                      <span className="muted">Comfort picks left</span>
                      <span className="mono" style={{ color: short ? "var(--bad)" : "var(--text)" }}>
                        {p.comfortLeft} / {gamesLeft} needed
                      </span>
                    </div>
                    <div className="meter" title={`${p.comfortLeft} comfort champions left for up to ${gamesLeft} games`}>
                      {Array.from({ length: Math.max(gamesLeft, p.comfortLeft) }).map((_, k) => (
                        <span key={k} style={{ background: k < p.comfortLeft ? (k < gamesLeft ? "var(--good)" : "rgba(52,211,153,0.4)") : "var(--bad)" }} />
                      ))}
                    </div>
                    <div className="dim" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {short ? `⚠ Runway short by ${-p.runway}: will play off-comfort if the series goes long` : `Runway +${p.runway}`}
                    </div>
                  </div>
                  <div className="row between" style={{ fontSize: 12 }}>
                    <span className="muted">Top-3 dependency</span>
                    <span className="mono" style={{ color: p.concentration > 0.8 ? "var(--warn)" : undefined }}>{pct(p.concentration)}</span>
                  </div>
                  <div className="chips">
                    {p.available.slice(0, 6).map((c) => (
                      <span className="chip" key={c.championId} title={`${name(c.championId)} · proficiency ${c.value.toFixed(2)}`}>
                        <ChampIcon id={c.championId} size={22} />
                        <span className={`tier ${tierOf(c.value)}`}>{tierOf(c.value)}</span>
                      </span>
                    ))}
                    {p.available.length === 0 && <span className="dim">No recorded champions left</span>}
                  </div>
                  {p.burned.length > 0 && (
                    <div>
                      <div className="eyebrow" style={{ marginBottom: 6, color: "var(--ember)" }}>Burned</div>
                      <div className="chips">
                        {p.burned.map((c) => (
                          <span className="chip burned" key={c.championId} title={`${name(c.championId)} · burned`}>
                            <ChampIcon id={c.championId} size={22} state="burned" />
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr)" }}>
            <div className="card">
              <div className="card-title">
                <h3>{isUs ? "Where they can hurt us" : "Denial targets"}</h3>
                <span className="dim" style={{ fontSize: 12 }}>expected comfort lost for the rest of the series if burned</span>
              </div>
              {sc.data.denialTargets.length === 0 && <p className="muted">No targets: pools are empty or the series is on its last game.</p>}
              {sc.data.denialTargets.map((d) => {
                const max = sc.data!.denialTargets[0]!.loss || 1;
                return (
                  <div className="bar-row" key={d.championId}>
                    <span className="row" style={{ gap: 8 }}>
                      <ChampIcon id={d.championId} size={26} />
                      <span>
                        {name(d.championId)} <span className="dim" style={{ fontSize: 11 }}>{d.playerHandle}</span>
                      </span>
                    </span>
                    <div className="bar-track">
                      <motion.div className="bar-fill" initial={{ width: 0 }} animate={{ width: `${(d.loss / max) * 100}%` }} style={{ background: isUs ? "var(--series-them)" : "var(--c-deny-future)" }} />
                    </div>
                    <span className="mono" style={{ textAlign: "right" }}>−{d.loss.toFixed(2)}</span>
                  </div>
                );
              })}
              <p className="dim" style={{ fontSize: 12, marginBottom: 0 }}>
                {isUs
                  ? "Under hard Fearless the opponent can pick these to burn them for us. Consider using them early or protecting them with bans."
                  : "Under hard Fearless, picking one of these for yourself removes it from this player for every remaining game."}
              </p>
            </div>
            <div className="stack" style={{ gap: 16 }}>
              <div className="card">
                <div className="card-title"><h3>Flex threats</h3></div>
                {sc.data.flexPicks.length === 0 && <p className="muted" style={{ margin: 0 }}>No champion sits at B-tier or above for two players.</p>}
                <div className="stack">
                  {sc.data.flexPicks.map((f) => (
                    <div key={f.championId} className="row">
                      <ChampIcon id={f.championId} size={30} />
                      <span><strong>{name(f.championId)}</strong> <span className="muted">· {f.players.join(", ")}</span></span>
                    </div>
                  ))}
                </div>
              </div>
              <BurnLedger series={series} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function BurnLedger({ series }: { series: Series }) {
  const played = series.games.filter((g) => g.actions.some((a) => a.type === "pick"));
  return (
    <div className="card">
      <div className="card-title">
        <h3>Burn ledger</h3>
        <span className="dim" style={{ fontSize: 12 }}>{series.fearless === "off" ? "standard draft: nothing burns" : `${series.fearless} Fearless`}</span>
      </div>
      {played.length === 0 && <p className="muted" style={{ margin: 0 }}>No picks yet.</p>}
      <div className="stack" style={{ gap: 6 }}>
        {played.map((g) => (
          <div key={g.number} className="row" style={{ gap: 4 }}>
            <span className="mono dim" style={{ width: 34, fontSize: 11 }}>G{g.number}</span>
            {g.actions.filter((a) => a.type === "pick" && a.championId).map((a) => (
              <ChampIcon key={a.championId} id={a.championId} size={26} state={g.winnerTeamId && series.fearless !== "off" ? "burned" : "plain"} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
