import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  buildContext,
  DRAFT_ORDER,
  fearlessLocks,
  isDraftComplete,
  isSeriesOver,
  nextStep,
  openRoles,
  opponentOf,
  proficiency,
  recommend,
  ROLES,
  sideTeam,
  type GameRecord,
  type Recommendation,
  type Role,
  type Series,
  type Side,
  type Team,
  type Tier,
} from "@burnline/engine";
import { api, type Forecast, type ProRecordsResponse } from "../lib/api";
import { useApp } from "../lib/store";
import { ChampIcon, COMPONENT_META, Decomposition, Spinner, TierBadge } from "../components/ui";

const ROLE_SHORT: Record<Role, string> = { TOP: "TOP", JUNGLE: "JGL", MID: "MID", BOT: "BOT", SUPPORT: "SUP" };

function stepsFor(side: Side, type: "ban" | "pick") {
  return DRAFT_ORDER.map((s, i) => ({ ...s, i })).filter((s) => s.side === side && s.type === type).map((s) => s.i);
}

function bestTier(team: Team, championId: string): { tier: Tier; handle: string; role: Role } | null {
  let best: { tier: Tier; handle: string; role: Role; v: number } | null = null;
  for (const p of team.players)
    for (const e of p.pool)
      if (e.championId === championId) {
        const v = proficiency(e);
        if (!best || v > best.v) best = { tier: e.tier, handle: p.handle, role: p.role, v };
      }
  return best;
}

function SideColumn({ game, side, team, isUs, activeStep }: { game: GameRecord; side: Side; team: Team; isUs: boolean; activeStep: number | null }) {
  const pickSteps = stepsFor(side, "pick");
  const banSteps = stepsFor(side, "ban");
  const actionAt = (i: number) => game.actions[i];
  return (
    <div className={`side-col ${side}`}>
      <div className="side-head">
        <span>{team.name}</span>
        <span className="eyebrow" style={{ color: side === "blue" ? "var(--blue-side)" : "var(--red-side)" }}>
          {side} {isUs ? "· us" : ""}
        </span>
      </div>
      {pickSteps.map((si, k) => {
        const a = actionAt(si);
        const player = a?.role ? team.players.find((p) => p.role === a.role) : undefined;
        const entry = player?.pool.find((e) => e.championId === a?.championId);
        return (
          <div key={si} className={`pick-slot ${activeStep === si ? "active" : ""}`}>
            <AnimatePresence mode="wait">
              {a?.championId ? (
                <motion.div key={a.championId} initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 380, damping: 22 }}>
                  <ChampIcon id={a.championId} size={44} />
                </motion.div>
              ) : (
                <div className="ph">P{k + 1}</div>
              )}
            </AnimatePresence>
            <div className="meta">
              {a?.championId ? (
                <>
                  <div className="n"><ChampName id={a.championId} /></div>
                  <div className="r row" style={{ gap: 6 }}>
                    {a.role && ROLE_SHORT[a.role]} · {player?.handle ?? "?"}
                    {entry ? <TierBadge tier={entry.tier} /> : <span title="Not in this player's recorded pool" style={{ color: "var(--warn)" }}>off-pool</span>}
                  </div>
                </>
              ) : (
                <div className="r">{activeStep === si ? "Picking…" : "—"}</div>
              )}
            </div>
          </div>
        );
      })}
      <div className="ban-row" aria-label={`${side} bans`}>
        {banSteps.map((si) => {
          const a = actionAt(si);
          return (
            <div key={si} className={`ban-slot ${activeStep === si ? "active" : ""}`}>
              {a ? a.championId ? <ChampIcon id={a.championId} size={34} state="banned" /> : <span className="dim" title="No ban">∅</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ChampName({ id }: { id: string }) {
  const { championById } = useApp();
  return <>{championById.get(id)?.name ?? id}</>;
}

export function WeightsPanel() {
  const { weights, setWeights } = useApp();
  const sliders = [
    { k: "denyNow", label: "α · Deny this game", max: 2, color: "var(--c-deny)" },
    { k: "denyFuture", label: "β · Deny rest of series", max: 2, color: "var(--c-deny-future)" },
    { k: "futureCost", label: "γ · Our future cost", max: 2, color: "var(--c-cost)" },
    { k: "winProbability", label: "Our per-game win chance", max: 0.95, min: 0.05, color: "var(--sky)" },
  ] as const;
  return (
    <div className="weights">
      {sliders.map((s) => (
        <label key={s.k} className="slider">
          <span><span className="legend"><span className="sw" style={{ background: s.color }} /></span>{s.label}</span>
          <span className="v">{s.k === "winProbability" ? `${Math.round(weights[s.k] * 100)}%` : weights[s.k].toFixed(2)}</span>
          <input type="range" min={"min" in s ? s.min : 0} max={s.max} step={0.05} value={weights[s.k]} onChange={(e) => setWeights({ ...weights, [s.k]: Number(e.target.value) })} />
        </label>
      ))}
      <button className="btn sm ghost" onClick={() => setWeights({ denyNow: 0.5, denyFuture: 0.7, futureCost: 1, winProbability: 0.5 })}>Reset to defaults</button>
    </div>
  );
}

export default function DraftBoard({ series, teams, gameNumber, onSeries }: { series: Series; teams: Team[]; gameNumber: number | null; onSeries: (s: Series) => void }) {
  const { champions, championById, weights, toast } = useApp();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "us" | "them" | "open">("all");
  const [staged, setStaged] = useState<string | null>(null);
  const [stagedRole, setStagedRole] = useState<Role | "">("");
  const [busy, setBusy] = useState(false);
  const [showWeights, setShowWeights] = useState(false);

  const teamById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t])), [teams]);
  const us = teamById[series.teamAId]!;
  const game = gameNumber ? series.games.find((g) => g.number === gameNumber) : undefined;
  const isLatest = !!game && series.games[series.games.length - 1]?.number === game.number;
  const step = game ? nextStep(game) : null;
  const editable = !!game && isLatest && !game.winnerTeamId && !!step;
  const actingId = game && step ? sideTeam(game, step.side) : null;
  const acting = actingId ? teamById[actingId] : null;
  const actingIsUs = actingId === series.teamAId;

  const recs: Recommendation[] = useMemo(() => {
    if (!game || !step || !editable) return [];
    try {
      return recommend(buildContext(series, game, teams, weights), 10);
    } catch {
      return [];
    }
  }, [series, game, step, editable, teams, weights]);
  const recRank = useMemo(() => new Map(recs.map((r, i) => [r.championId, i + 1])), [recs]);

  // Raw pro records shown as context. They are not in the score: they don't predict later results (docs/DRAFT_STRENGTH.md).
  const [records, setRecords] = useState<ProRecordsResponse | null>(null);
  useEffect(() => {
    api.proRecords().then(setRecords, () => setRecords(null));
  }, []);
  const history = (r: Recommendation): string | null => {
    if (!records || r.type !== "pick" || !r.role || !game || !step) return null;
    const R = records.records;
    const name = (id: string) => championById.get(id)?.name ?? id;
    const fmtRec = (x: [number, number]) => `${x[1]}–${x[0] - x[1]}`;
    const parts: string[] = [];
    const c = R.champ[`${r.role}|${r.championId}`];
    if (c) parts.push(`${fmtRec(c)} in pro ${r.role.toLowerCase()} (120 d)`);
    const opp = game.actions.find((a) => a.type === "pick" && a.side !== step.side && a.role === r.role && a.championId);
    if (opp) {
      const m = R.matchup[`${r.role}|${r.championId}|${opp.championId}`];
      parts.push(m ? `${fmtRec(m)} vs ${name(opp.championId)}` : `no pro games vs ${name(opp.championId)}`);
    }
    const pairs = game.actions
      .filter((a) => a.type === "pick" && a.side === step.side && a.championId)
      .map((a) => ({ id: a.championId, rec: R.synergy[r.championId < a.championId ? `${r.championId}|${a.championId}` : `${a.championId}|${r.championId}`] }))
      .filter((x): x is { id: string; rec: [number, number] } => !!x.rec && x.rec[0] >= 5)
      .sort((a, b) => b.rec[0] - a.rec[0]);
    if (pairs[0]) parts.push(`${fmtRec(pairs[0].rec)} with ${name(pairs[0].id)}`);
    return parts.length ? parts.join(" · ") : null;
  };

  const locked = useMemo(() => (game && actingId ? fearlessLocks(series, actingId, game.number) : new Set<string>()), [series, game, actingId]);
  const lockedAny = useMemo(() => {
    if (!game) return new Set<string>();
    const a = fearlessLocks(series, series.teamAId, game.number);
    for (const c of fearlessLocks(series, series.teamBId, game.number)) a.add(c);
    return a;
  }, [series, game]);
  const used = useMemo(() => new Set(game?.actions.map((a) => a.championId).filter(Boolean) ?? []), [game]);

  useEffect(() => {
    setStaged(null);
    setStagedRole("");
  }, [game?.actions.length, gameNumber]);

  const them = teamById[opponentOf(series, series.teamAId)]!;
  const usPool = useMemo(() => new Set(us.players.flatMap((p) => p.pool.map((e) => e.championId))), [us]);
  const themPool = useMemo(() => new Set(them.players.flatMap((p) => p.pool.map((e) => e.championId))), [them]);

  const list = useMemo(() => {
    const n = q.toLowerCase().replace(/[^a-z]/g, "");
    return champions.filter((c) => {
      if (n && !c.name.toLowerCase().replace(/[^a-z]/g, "").includes(n)) return false;
      if (filter === "us") return usPool.has(c.id);
      if (filter === "them") return themPool.has(c.id);
      if (filter === "open") return !used.has(c.id) && !locked.has(c.id);
      return true;
    });
  }, [champions, q, filter, usPool, themPool, used, locked]);

  const stage = (id: string) => {
    if (!editable || used.has(id) || locked.has(id)) return;
    setStaged(id);
    if (step?.type === "pick" && acting) {
      const rec = recs.find((r) => r.championId === id);
      const open = openRoles(game!, step.side);
      const fromPool = acting.players.filter((p) => open.includes(p.role) && p.pool.some((e) => e.championId === id)).sort((a, b) => {
        const va = proficiency(a.pool.find((e) => e.championId === id)!);
        const vb = proficiency(b.pool.find((e) => e.championId === id)!);
        return vb - va;
      })[0];
      setStagedRole(rec?.role ?? fromPool?.role ?? open[0] ?? "");
    }
  };

  const commit = async (championId: string, role?: Role) => {
    if (!game) return;
    setBusy(true);
    try {
      onSeries(await api.act(series.id, game.number, championId, role));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doUndo = async () => {
    if (!game) return;
    setBusy(true);
    try {
      onSeries(await api.undo(series.id, game.number));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setWinner = async (teamId: string | null) => {
    if (!game) return;
    setBusy(true);
    try {
      onSeries(await api.winner(series.id, game.number, teamId));
      if (teamId) toast("ok", `${teamById[teamId]!.name} wins game ${game.number}. Picks are now burned.`);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startGame = async (blueTeamId: string) => {
    setBusy(true);
    try {
      onSeries(await api.nextGame(series.id, blueTeamId));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
      if (e.key === "Enter" && staged && editable && !busy) commit(staged, step?.type === "pick" ? (stagedRole as Role) || undefined : undefined);
      if ((e.ctrlKey || e.metaKey) && e.key === "z" && editable && !busy && game && game.actions.length) {
        e.preventDefault();
        doUndo();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  // ---------- start-of-series / between-games states ----------
  const last = series.games[series.games.length - 1];
  const over = isSeriesOver(series);
  const canStartNext = !over && series.games.length < series.bestOf && (!last || !!last.winnerTeamId);
  if (!game) {
    return (
      <StartGamePanel series={series} teams={teams} number={series.games.length + 1} disabled={!canStartNext || busy} onStart={startGame} over={over} />
    );
  }

  const blueTeam = teamById[game.blueTeamId]!;
  const redTeam = teamById[game.redTeamId]!;
  const done = isDraftComplete(game);
  const stagedChamp = staged ? championById.get(staged) : null;

  return (
    <div className="draft-main">
      <div>
        {editable && step && acting ? (
          <div className="step-banner">
            <div>
              <div className="eyebrow">Game {game.number} · step {step.index + 1} / 20 · phase {step.phase}</div>
              <div className="what">
                <span className={`side-${step.side}`}>{acting.name}</span> {step.type === "ban" ? "bans" : "picks"}
                {!actingIsUs && <span className="dim" style={{ fontSize: 13, fontWeight: 500 }}> · enter the opponent's choice</span>}
              </div>
            </div>
            <div className="row">
              <button className="btn sm ghost" onClick={doUndo} disabled={busy || game.actions.length === 0} title="Undo (Ctrl+Z)">↶ Undo</button>
            </div>
          </div>
        ) : (
          <div className="step-banner">
            <div>
              <div className="eyebrow">Game {game.number}</div>
              <div className="what">
                {game.winnerTeamId ? `${teamById[game.winnerTeamId]!.name} won` : done ? "Draft complete: who won?" : "Viewing a past draft"}
              </div>
            </div>
            <div className="row">
              {done && !game.winnerTeamId && isLatest && (
                <>
                  <button className="btn sm ghost" onClick={doUndo} disabled={busy}>↶ Undo last pick</button>
                  <button className="btn sm" onClick={() => setWinner(series.teamAId)} disabled={busy}>{teamById[series.teamAId]!.name} won</button>
                  <button className="btn sm" onClick={() => setWinner(series.teamBId)} disabled={busy}>{teamById[series.teamBId]!.name} won</button>
                </>
              )}
              {game.winnerTeamId && isLatest && (
                <button className="btn sm ghost" onClick={() => setWinner(null)} disabled={busy}>Clear result</button>
              )}
            </div>
          </div>
        )}
        <div className="progress" style={{ marginBottom: 14 }}><div style={{ width: `${(game.actions.length / 20) * 100}%` }} /></div>

        <div className="draft-layout">
          <SideColumn game={game} side="blue" team={blueTeam} isUs={blueTeam.id === series.teamAId} activeStep={editable && step?.side === "blue" ? step.index : null} />
          <div className="card flat" style={{ padding: 12 }}>
            <div className="champ-toolbar">
              <input className="input" style={{ flex: 1, minWidth: 140 }} placeholder="Search champions…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search champions" />
              <div className="seg">
                {([
                  ["all", "All"],
                  ["open", "Legal"],
                  ["us", us.tag],
                  ["them", them.tag],
                ] as const).map(([k, l]) => (
                  <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>
                ))}
              </div>
            </div>
            <div className="legend" style={{ marginBottom: 8 }}>
              <span><TierBadge tier="S" /> our best tier</span>
              <span><span className="sw" style={{ background: "var(--series-them)", borderRadius: 99 }} />in {them.tag} pool</span>
              <span style={{ color: "var(--ember)" }}>ash = burned by Fearless</span>
            </div>
            <div className="champ-grid" role="listbox" aria-label="Champions">
              {list.map((c) => {
                const isUsed = used.has(c.id);
                const isLocked = locked.has(c.id) || (!editable && lockedAny.has(c.id));
                const t = bestTier(us, c.id);
                const r = recRank.get(c.id);
                const disabled = !editable || isUsed || isLocked;
                return (
                  <button
                    key={c.id}
                    className={`champ-cell ${staged === c.id ? "selected" : ""}`}
                    disabled={disabled}
                    onClick={() => stage(c.id)}
                    onDoubleClick={() => editable && !disabled && commit(c.id, step?.type === "pick" ? ((stagedRole as Role) || undefined) : undefined)}
                    title={`${c.name}${isLocked ? " · burned (Fearless)" : isUsed ? " · already used this game" : ""}${t ? ` · ${t.handle} ${t.tier}-tier` : ""}`}
                    style={{ opacity: isUsed ? 0.28 : 1 }}
                  >
                    <ChampIcon id={c.id} size={52} state={isLocked ? "burned" : "plain"} />
                    {t && !isLocked && <span className="badge"><TierBadge tier={t.tier} /></span>}
                    {themPool.has(c.id) && !isLocked && <span className="badge2" />}
                    {r && r <= 5 && <span className="rank">#{r}</span>}
                    <span className="cn">{c.name}</span>
                  </button>
                );
              })}
              {list.length === 0 && <div className="dim" style={{ gridColumn: "1/-1", padding: 20 }}>No champions match.</div>}
            </div>
            <AnimatePresence>
              {editable && step && (
                <motion.div className="confirm-bar" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  {stagedChamp ? (
                    <>
                      <ChampIcon id={stagedChamp.id} size={36} />
                      <strong>{stagedChamp.name}</strong>
                      {step.type === "pick" && (
                        <select className="select" style={{ height: 32 }} value={stagedRole} onChange={(e) => setStagedRole(e.target.value as Role)} aria-label="Role">
                          {openRoles(game, step.side).map((r) => (
                            <option key={r} value={r}>{r} · {acting?.players.find((p) => p.role === r)?.handle}</option>
                          ))}
                        </select>
                      )}
                    </>
                  ) : (
                    <span className="muted">Select a champion{step.type === "ban" ? " to ban" : ""}, or click a recommendation.</span>
                  )}
                  <span style={{ flex: 1 }} />
                  {step.type === "ban" && (
                    <button className="btn sm ghost" onClick={() => commit("")} disabled={busy}>Skip ban</button>
                  )}
                  <button className={`btn sm ${step.type === "ban" ? "ember" : "primary"}`} disabled={!staged || busy} onClick={() => commit(staged!, step.type === "pick" ? ((stagedRole as Role) || undefined) : undefined)}>
                    {busy ? <Spinner /> : null} {step.type === "ban" ? "Ban" : "Lock in"} <span className="mono dim" style={{ fontSize: 10 }}>↵</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <SideColumn game={game} side="red" team={redTeam} isUs={redTeam.id === series.teamAId} activeStep={editable && step?.side === "red" ? step.index : null} />
        </div>

        {game.winnerTeamId && isLatest && canStartNext && (
          <div style={{ marginTop: 16 }}>
            <StartGamePanel series={series} teams={teams} number={series.games.length + 1} disabled={busy} onStart={startGame} over={false} compact />
          </div>
        )}
        {over && isLatest && game.winnerTeamId && (
          <div className="note-box" style={{ marginTop: 16 }}>Series decided. Review the plan and scouting tabs for the post-series picture.</div>
        )}
      </div>

      {/* ---------- recommendations ---------- */}
      <aside className="card" style={{ position: "sticky", top: 76 }}>
        <div className="card-title">
          <h3>{editable ? (actingIsUs ? "Recommended for us" : `Likely ${acting?.tag} ${step?.type}s`) : "Recommendations"}</h3>
          <button className="btn sm ghost" onClick={() => setShowWeights((v) => !v)} aria-expanded={showWeights}>⚙ Weights</button>
        </div>
        <AnimatePresence>
          {showWeights && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden", marginBottom: 14 }}>
              <WeightsPanel />
            </motion.div>
          )}
        </AnimatePresence>
        {!editable && <p className="muted" style={{ margin: 0 }}>Recommendations appear while a draft is in progress.</p>}
        {editable && recs.length === 0 && <div className="note-box">No pool champions left for this action. Any legal champion can be entered from the grid.</div>}
        {editable && !actingIsUs && <ForecastPanel first seriesId={series.id} actionKey={`${game!.number}:${game!.actions.length}`} actingName={acting?.name ?? ""} onPick={stage} />}
        {editable && !actingIsUs && recs.length > 0 && <h4 className="rec-sub">Their best options by Burnline's series value</h4>}
        {editable && !actingIsUs && (
          <p className="dim" style={{ fontSize: 12, marginTop: 0 }}>
            Modelled from {acting?.name}'s perspective using their recorded pools: a forecast of their best options, not a certainty.
          </p>
        )}
        <div className="rec-list">
          {recs.slice(0, 7).map((r, i) => (
            <motion.button key={r.championId} className={`rec ${i === 0 ? "top" : ""}`} onClick={() => stage(r.championId)} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <ChampIcon id={r.championId} size={40} />
              <div>
                <div className="name">{championById.get(r.championId)?.name ?? r.championId}</div>
                <div className="dim" style={{ fontSize: 11.5 }}>{r.type === "pick" ? `${r.role} · ${r.playerHandle}` : "ban"}</div>
                <Decomposition rec={r} weights={weights} />
              </div>
              <span className="score">{r.score.toFixed(2)}</span>
              <div className="why">{r.reasons.slice(0, 3).map((x) => <span key={x}>{x}</span>)}</div>
              {history(r) && <div className="hist" title="Raw pro records (Leaguepedia, CC BY-SA). Context only: past win rates do not predict later pro results, so they are not part of the score.">Pro history: {history(r)}</div>}
            </motion.button>
          ))}
        </div>
        {editable && recs.length > 0 && (
          <div className="legend" style={{ marginTop: 12 }}>
            {COMPONENT_META.map((m) => (
              <span key={m.key}><span className="sw" style={{ background: m.color }} />{m.label}{m.sign < 0 ? " (−)" : ""}</span>
            ))}
          </div>
        )}
        {editable && actingIsUs && <ForecastPanel seriesId={series.id} actionKey={`${game!.number}:${game!.actions.length}`} actingName={acting?.name ?? ""} onPick={stage} />}
      </aside>
    </div>
  );
}

/** Learned forecast of the acting team's next action, from real pro drafts, with its backtested accuracy. */
function ForecastPanel({ seriesId, actionKey, actingName, onPick, first }: { seriesId: string; actionKey: string; actingName: string; onPick: (id: string) => void; first?: boolean }) {
  const { championById } = useApp();
  const [f, setF] = useState<Forecast | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.forecast(seriesId).then((x) => live && setF(x), (e: Error) => live && (setF(null), setErr(e.message)));
    return () => {
      live = false;
    };
  }, [seriesId, actionKey]);
  if (err) return <p className="dim small" style={{ marginTop: 14 }}>Pro-data forecast unavailable: {err}</p>;
  if (!f) return null;
  const top = f.predictions[0]?.p ?? 1;
  const pct = (x?: number) => (x === undefined ? "—" : `${Math.round(x * 100)}%`);
  return (
    <div className={`forecast ${first ? "first" : ""}`}>
      <div className="row between" style={{ alignItems: "baseline" }}>
        <h4>What pros in this seat {f.type} next</h4>
        <span className="eyebrow">learned · real drafts</span>
      </div>
      <div className="fc-list">
        {f.predictions.slice(0, 6).map((x) => (
          <button key={x.championId} className="fc-row" onClick={() => onPick(x.championId)} title={`${(x.p * 100).toFixed(1)}% probability`}>
            <ChampIcon id={x.championId} size={26} />
            <span className="fc-name">{championById.get(x.championId)?.name ?? x.championId}</span>
            <span className="fc-bar"><span style={{ width: `${(x.p / top) * 100}%` }} /></span>
            <span className="mono small">{(x.p * 100).toFixed(1)}%</span>
          </button>
        ))}
      </div>
      <p className="dim small" style={{ margin: "8px 0 0" }}>
        {actingName}: {f.coverage.actingPlayersInProData}/5 players found in pro data{f.coverage.teamInProData ? "" : ", team history not found"}. On {f.backtest.testGames.toLocaleString()} unseen 2026 pro drafts the real {f.type} was this model's top
        choice {pct(f.backtest.hit1)} of the time, in its top 5 {pct(f.backtest.hit5)}, top 10 {pct(f.backtest.hit10)}.
      </p>
    </div>
  );
}

function StartGamePanel({ series, teams, number, disabled, onStart, over, compact }: { series: Series; teams: Team[]; number: number; disabled: boolean; onStart: (blue: string) => void; over: boolean; compact?: boolean }) {
  const last = series.games[series.games.length - 1];
  const defaultBlue = last?.winnerTeamId ? opponentOf(series, last.winnerTeamId) : series.teamAId;
  const [blue, setBlue] = useState(defaultBlue);
  useEffect(() => setBlue(defaultBlue), [defaultBlue]);
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? id;
  if (over) return <div className="empty"><h3>Series decided</h3></div>;
  return (
    <div className={compact ? "card" : "empty"} style={compact ? { display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" } : undefined}>
      {!compact && <h3>Ready for game {number}</h3>}
      <span className="muted">{compact ? `Game ${number}: ` : ""}{last?.winnerTeamId ? `${name(opponentOf(series, last.winnerTeamId))} lost the last game and usually chooses side.` : "Choose who starts on blue side."}</span>
      <div className="seg">
        {[series.teamAId, series.teamBId].map((id) => (
          <button key={id} className={blue === id ? "on" : ""} onClick={() => setBlue(id)}>{name(id)} blue</button>
        ))}
      </div>
      <button className="btn primary" disabled={disabled} onClick={() => onStart(blue)}>Start game {number} draft →</button>
    </div>
  );
}

export { ROLES };
