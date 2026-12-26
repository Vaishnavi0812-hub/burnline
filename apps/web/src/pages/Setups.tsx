import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ROLE_NAMES, type KindProfile, type MapSide, type ObjectiveKind } from "@burnline/engine";
import { api, type CounterSetup, type Formation, type SetupInstance, type SetupStatus, type SetupTeam } from "../lib/api";
import { useApp, useLoad } from "../lib/store";
import { ErrorBox, Skeleton, Spinner } from "../components/ui";
import { FormationMap } from "../components/FormationMap";
import { KIND_NAME, SetupReplay } from "../components/SetupReplay";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const pp = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)} pts`;
const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const DEFAULT_TEAM = /cloud9/i;

export default function Setups() {
  const status = useLoad(() => api.setupStatus(), []);
  if (status.loading) return <Skeleton h={420} />;
  if (status.error) return <ErrorBox message={status.error} onRetry={status.reload} />;
  const st = status.data!;
  if (!st.available) return <Unavailable st={st} />;
  return <SetupsWorkspace st={st} />;
}

function Unavailable({ st }: { st: Extract<SetupStatus, { available: false }> }) {
  return (
    <div className="empty setup-empty">
      <div className="eyebrow">Objective setups</div>
      <h3>{st.reason}</h3>
      <p className="muted">
        Setup scouting is computed on this machine from the official Sky's The Limit GRID data. That data is licensed for the hackathon only, so it is never bundled with Burnline. Build it once:
      </p>
      <pre className="code" style={{ maxWidth: "100%", overflowX: "auto", whiteSpace: "pre" }}>{st.howTo.join("\n")}</pre>
      <p className="dim">Then restart the server. Extraction takes about five minutes for all 745 series.</p>
    </div>
  );
}

function SetupsWorkspace({ st }: { st: Extract<SetupStatus, { available: true }> }) {
  const { version } = useApp();
  const [params, setParams] = useSearchParams();
  const teams = useLoad(() => api.setupTeams(), []);
  const teamId = params.get("team") ?? teams.data?.find((t) => DEFAULT_TEAM.test(t.name))?.id ?? teams.data?.[0]?.id ?? null;
  const kind = (params.get("kind") as ObjectiveKind) ?? "dragon";
  const [moment, setMoment] = useState<"spawn" | "play">("play");
  const [team, setTeam] = useState<SetupTeam | null>(null);
  const [teamErr, setTeamErr] = useState<string | null>(null);
  const [formation, setFormation] = useState<Formation | null>(null);
  const [replay, setReplay] = useState<{ inst: SetupInstance; focus: MapSide } | null>(null);
  const [loadingReplay, setLoadingReplay] = useState<number | null>(null);
  const [shown, setShown] = useState(25);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    next.set(k, v);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if (!teamId) return;
    setTeam(null);
    setTeamErr(null);
    setReplay(null);
    setShown(25);
    api.setupTeam(teamId).then(setTeam, (e: Error) => setTeamErr(e.message));
  }, [teamId]);

  useEffect(() => {
    if (!teamId) return;
    setFormation(null);
    setReplay(null);
    api.formation(teamId, kind, moment).then(setFormation, (e: Error) => setTeamErr(e.message));
  }, [teamId, kind, moment]);

  const kp = team?.profile.kinds.find((k) => k.kind === kind) ?? null;
  const lk = team?.league.kinds.find((k) => k.kind === kind) ?? null;
  const instances = useMemo(
    () =>
      (team?.instances ?? [])
        .map((s, index) => ({ s, index }))
        .filter((x) => x.s.kind === kind)
        .sort((a, b) => b.s.date.localeCompare(a.s.date) || b.s.seriesId.localeCompare(a.s.seriesId) || a.s.gameNumber - b.s.gameNumber || a.s.spawnAt - b.s.spawnAt),
    [team, kind],
  );
  const kindFindings = (team?.findings ?? []).filter((f) => f.kind === kind);
  const otherFindings = (team?.findings ?? []).filter((f) => f.kind !== kind).slice(0, 4);

  const openReplay = (index: number, focus: MapSide) => {
    if (!teamId) return;
    setLoadingReplay(index);
    api.setupInstance(teamId, index).then(
      (inst) => {
        setReplay({ inst, focus });
        setLoadingReplay(null);
        document.querySelector(".setup-kpis")?.scrollIntoView({ behavior: "smooth", block: "start" });
      },
      (e: Error) => {
        setTeamErr(e.message);
        setLoadingReplay(null);
      },
    );
  };

  return (
    <div className="setups">
      <header className="setups-head">
        <div>
          <div className="eyebrow">Macro scouting · objective setups</div>
          <h1 className="display">How {team?.name ?? "a team"} plays neutral objectives</h1>
          <p className="muted lead">
            Reconstructed from every player position in the official GRID feeds: who is at the pit when it spawns, who stays away, and whether their positioning wins objectives the game state says they should lose.
          </p>
        </div>
        <div className="setups-controls">
          <label className="label" htmlFor="team-select">
            Team
          </label>
          <select id="team-select" className="input" value={teamId ?? ""} onChange={(e) => set("team", e.target.value)}>
            {(teams.data ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.games} games
              </option>
            ))}
          </select>
          <span className="pill ok" title={st.source}>
            <span className="dot" />
            Official GRID data · {st.games.toLocaleString()} games · local only
          </span>
        </div>
      </header>

      {teamErr && <ErrorBox message={teamErr} />}

      <div className="tabs kind-tabs" role="tablist">
        {(team?.profile.kinds ?? []).map((k) => (
          <button key={k.kind} role="tab" aria-selected={k.kind === kind} className={k.kind === kind ? "on" : ""} onClick={() => set("kind", k.kind)}>
            {KIND_NAME[k.kind]} <span className="dim mono">{k.n}</span>
          </button>
        ))}
      </div>

      {!team ? (
        <Skeleton h={360} />
      ) : kp && lk ? (
        <>
          <Kpis k={kp} l={lk} />
          {replay && (
            <section className="card setup-replay">
              <SetupReplay inst={replay.inst} focus={replay.focus} onClose={() => setReplay(null)} />
            </section>
          )}
          <div className="setup-grid">
            <section className="card setup-map">
              {
                <>
                  <div className="card-title">
                    <h3>Formation</h3>
                    <div className="seg" role="group" aria-label="Moment">
                      <button className={moment === "play" ? "on" : ""} onClick={() => setMoment("play")}>
                        20 s before the take
                      </button>
                      <button className={moment === "spawn" ? "on" : ""} onClick={() => setMoment("spawn")}>
                        At the spawn
                      </button>
                    </div>
                  </div>
                  {formation ? <FormationMap formation={formation} version={version} /> : <Skeleton h={480} />}
                  <p className="dim small">
                    Inner circle: committed to the pit (3,000 units). Outer circle: can arrive within seconds (5,500 units). Pick a row below to replay that objective.
                  </p>
                </>
              }
            </section>
            <aside className="stack">
              <section className="card">
                <div className="card-title">
                  <h3>Scouting findings</h3>
                  <span className="dim small">vs league, |z| ≥ 2</span>
                </div>
                {kindFindings.length === 0 && <p className="dim">No {KIND_NAME[kind]} habit differs from the league by more than noise.</p>}
                <ul className="findings">
                  {kindFindings.slice(0, 6).map((f, i) => (
                    <li key={i}>
                      <span className={`fz ${f.z > 0 ? "up" : "down"}`}>{f.z > 0 ? "▲" : "▼"}</span>
                      <span>{f.text}</span>
                      <span className="dim mono small">n={f.n} · z={f.z.toFixed(1)}</span>
                    </li>
                  ))}
                </ul>
                {otherFindings.length > 0 && (
                  <>
                    <div className="eyebrow" style={{ marginTop: 14 }}>
                      Elsewhere
                    </div>
                    <ul className="findings small">
                      {otherFindings.map((f, i) => (
                        <li key={i}>
                          <span className={`fz ${f.z > 0 ? "up" : "down"}`}>{f.z > 0 ? "▲" : "▼"}</span>
                          <span>{f.text}</span>
                          <span className="dim mono small">z={f.z.toFixed(1)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
              {teamId && <CounterPanel teamId={teamId} kind={kind} teamName={team?.name ?? ""} />}
              <RolePresence k={kp} l={lk} />
              <GoldStates k={kp} l={lk} />
            </aside>
          </div>

          <section className="card">
            <div className="card-title">
              <h3>Every {KIND_NAME[kind]} spawn</h3>
              <span className="dim small">{instances.length} spawns · newest first</span>
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Opponent</th>
                  <th>Game</th>
                  <th>Objective</th>
                  <th>Spawn</th>
                  <th>Side</th>
                  <th>Result</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {instances.slice(0, shown).map(({ s, index }) => (
                  <tr key={index} className={replay?.inst.summary === s ? "sel" : ""}>
                    <td className="mono">{s.date}</td>
                    <td>{s.opponent}</td>
                    <td className="mono">G{s.gameNumber}</td>
                    <td>{s.npc === "voidGrub" ? "Void Grubs" : s.npc.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}</td>
                    <td className="mono">{fmtClock(s.spawnAt)}</td>
                    <td>
                      <span className={`side-dot ${s.side}`} /> {s.side}
                    </td>
                    <td>{s.taker === null ? <span className="dim">not taken</span> : s.taker === s.side ? <span className="good">taken</span> : <span className="bad">lost</span>}</td>
                    <td>
                      <button className="btn sm" onClick={() => openReplay(index, s.side)} disabled={loadingReplay !== null}>
                        {loadingReplay === index ? <Spinner /> : "Replay"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {instances.length > shown && (
              <button className="btn ghost" onClick={() => setShown(shown + 50)}>
                Show more ({instances.length - shown} left)
              </button>
            )}
          </section>

          <ModelCard st={st} />
        </>
      ) : (
        <div className="empty">
          <h3>No {KIND_NAME[kind]} data for this team</h3>
        </div>
      )}
    </div>
  );
}

function Kpis({ k, l }: { k: KindProfile; l: KindProfile }) {
  const tiles = [
    { label: "Take rate", v: pct(k.takeRate), sub: `league ${pct(l.takeRate)} · 95% CI ${pct(k.takeRateCI[0])}–${pct(k.takeRateCI[1])}` },
    { label: "Ready at spawn", v: pct(k.readyRate), sub: `3+ players at the pit · league ${pct(l.readyRate)}` },
    { label: "Players at the fight", v: k.playCommitted.toFixed(1), sub: `20 s before the take · opponents ${k.playOpponentCommitted.toFixed(1)}` },
    { label: "Conceded", v: pct(k.concedeRate), sub: `no contest at spawn · league ${pct(l.concedeRate)}` },
    { label: "Setup value", v: pp(k.setupAdded), sub: "xObj change over the last minute", tone: k.setupAdded },
    { label: "Execution", v: pp(k.execution), sub: "taken minus xObj at spawn", tone: k.execution },
  ];
  return (
    <div className="kpis setup-kpis">
      {tiles.map((t) => (
        <div key={t.label} className="kpi">
          <div className="l">{t.label}</div>
          <div className={`v mono ${t.tone === undefined ? "" : t.tone > 0.02 ? "good" : t.tone < -0.02 ? "bad" : ""}`}>{t.v}</div>
          <div className="dim small">{t.sub}</div>
        </div>
      ))}
    </div>
  );
}

function RolePresence({ k, l }: { k: KindProfile; l: KindProfile }) {
  return (
    <section className="card">
      <div className="card-title">
        <h3>Who joins the fight</h3>
        <span className="dim small">in the area 20 s before the take</span>
      </div>
      <div className="role-bars">
        {ROLE_NAMES.map((r, i) => {
          const team = 1 - (k.absentRole[i] ?? 0);
          const league = 1 - (l.absentRole[i] ?? 0);
          return (
            <div key={r} className="role-bar">
              <span className="rb-label">{r}</span>
              <span className="rb-track">
                <span className="rb-fill us" style={{ width: pct(team) }} />
                <span className="rb-league" style={{ left: pct(league) }} title={`League ${pct(league)}`} />
              </span>
              <span className="mono small">{pct(team)}</span>
            </div>
          );
        })}
      </div>
      <div className="legend">
        <span>
          <span className="sw" style={{ background: "var(--series-us)" }} /> This team
        </span>
        <span>
          <span className="sw tick" /> League average
        </span>
        <span className="dim">{k.played} takes</span>
      </div>
    </section>
  );
}

/**
 * Prescriptive view: how often league teams took this objective when they committed N players,
 * weighted by how many this opponent usually commits. Association, validated on 2026 spawns.
 */
const pts = (x: number) => `${Math.round(x * 100)} point${Math.round(x * 100) === 1 ? "" : "s"}`;
const ordinal = (n: number) => ["zeroth", "first", "second", "third", "fourth", "fifth"][n] ?? `${n}th`;

function CounterPanel({ teamId, kind, teamName }: { teamId: string; kind: ObjectiveKind; teamName: string }) {
  const [gold, setGold] = useState<"all" | "ahead" | "even" | "behind">("all");
  const [c, setC] = useState<CounterSetup | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.counterSetup(teamId, kind, gold).then((x) => live && setC(x), (e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [teamId, kind, gold]);
  const opts = (c?.options ?? []).filter((o) => o.support >= 15);
  // Sweet spot: the player count after which each extra player adds under 3 points (among well-supported rows).
  let sweet = opts[0];
  for (let i = 1; i < opts.length; i++) if (opts[i]!.takeRate - opts[i - 1]!.takeRate >= 0.03) sweet = opts[i];
  const sweetIdx = sweet ? opts.indexOf(sweet) : -1;
  const lastGain = sweetIdx > 0 ? sweet!.takeRate - opts[sweetIdx - 1]!.takeRate : 0;
  const after = opts.slice(sweetIdx + 1);
  const maxAfter = after.length ? Math.max(...after.map((o, i) => o.takeRate - (i === 0 ? sweet!.takeRate : after[i - 1]!.takeRate))) : 0;
  const histTotal = c ? c.opponentHistogram.reduce((a, b) => a + b, 0) : 0;
  const usual = c && histTotal ? c.opponentHistogram.indexOf(Math.max(...c.opponentHistogram)) : null;
  return (
    <section className="card counter">
      <div className="card-title">
        <h3>Counter-setup</h3>
        <div className="seg sm">
          {(["all", "ahead", "even", "behind"] as const).map((g) => (
            <button key={g} className={gold === g ? "on" : ""} onClick={() => setGold(g)} title={g === "all" ? "Any gold state" : `Our team ${g} on gold at the spawn`}>
              {g === "all" ? "Any" : g[0]!.toUpperCase() + g.slice(1)}
            </button>
          ))}
        </div>
      </div>
      {err && <p className="dim small">{err}</p>}
      {c && c.spawns === 0 && <p className="dim">No {KIND_NAME[kind]} spawns for this team.</p>}
      {c && c.spawns > 0 && (
        <>
          <p className="dim small" style={{ marginTop: 0 }}>
            When {KIND_NAME[kind]} spawns, {teamName} most often has <b>{usual}</b> player{usual === 1 ? "" : "s"} at the pit ({c.spawns} spawns). League teams that met that mix with:
          </p>
          <div className="counter-bars">
            {c.options.map((o) => {
              const thin = o.support < 15;
              return (
                <div key={o.committed} className={`cb-row ${thin ? "thin" : ""} ${sweet?.committed === o.committed ? "sweet" : ""}`} title={`${o.committed} committed: ${(o.takeRate * 100).toFixed(1)}% taken, about ${o.support} league spawns behind this estimate${thin ? " (too few to rely on)" : ""}`}>
                  <span className="mono small">{o.committed} at pit</span>
                  <span className="cb-bar"><span style={{ width: `${o.takeRate * 100}%` }} /></span>
                  <span className="mono small">{(o.takeRate * 100).toFixed(0)}%</span>
                </div>
              );
            })}
          </div>
          {sweet && (
            <p className="small" style={{ marginBottom: 4 }}>
              <b>Bring {sweet.committed}.</b> {sweetIdx > 0 ? `The ${ordinal(sweet.committed)} player adds ${pts(lastGain)}` : `${sweet.committed} is already the best supported option`}
              {after.length ? `; each player beyond that adds at most ${pts(Math.max(0, maxAfter))}.` : "."}
            </p>
          )}
          <p className="dim small" style={{ margin: 0 }}>
            Association from {c.validation ? `league spawns; commit counts alone predicted 2026 outcomes with AUC ${c.validation.auc.toFixed(3)}` : "league spawns"}. Faded rows have under 15 spawns behind them.
          </p>
        </>
      )}
    </section>
  );
}

function GoldStates({ k, l }: { k: KindProfile; l: KindProfile }) {
  const rows = [
    ["ahead", "Ahead > 1.5k"],
    ["even", "Even"],
    ["behind", "Behind > 1.5k"],
  ] as const;
  return (
    <section className="card">
      <div className="card-title">
        <h3>By gold state at spawn</h3>
      </div>
      <table className="table compact">
        <thead>
          <tr>
            <th />
            <th>Spawns</th>
            <th>Taken</th>
            <th>Conceded</th>
            <th>League conceded</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([g, label]) => {
            const s = k.byGold[g];
            return (
              <tr key={g}>
                <td>{label}</td>
                <td className="mono">{s.n}</td>
                <td className="mono">{s.n ? pct(s.taken / s.n) : "–"}</td>
                <td className="mono">{s.n ? pct(s.concedeRate) : "–"}</td>
                <td className="mono dim">{pct(l.byGold[g].concedeRate)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function ModelCard({ st }: { st: Extract<SetupStatus, { available: true }> }) {
  const e = st.evaluation;
  const [open, setOpen] = useState(false);
  const rows = [
    ["Gold only, 60 s before spawn", e.baseline],
    ["Game state, 60 s before spawn", e.pre],
    ["Game state + positions, at spawn", e.setup],
  ] as const;
  const cal = e.setup.calibration;
  return (
    <section className="card model-card">
      <button className="card-title as-button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h3>How reliable is xObj?</h3>
        <span className="dim small">
          Held-out AUC {e.baseline.auc.toFixed(3)} → {e.setup.auc.toFixed(3)} · {open ? "hide" : "show"} the evaluation
        </span>
      </button>
      {open && (
        <div className="model-body">
          <p className="muted">
            Expected objective control (xObj) is a logistic regression that estimates the chance a team takes an objective. It was trained on {e.train.toLocaleString()} spawns from 2025 and tested on {e.test.toLocaleString()} spawns from {e.trainUntil.slice(0, 4)} that it never saw (each spawn read from both teams' side).
          </p>
          <table className="table compact">
            <thead>
              <tr>
                <th>Model</th>
                <th>AUC</th>
                <th>Log loss</th>
                <th>Brier</th>
                <th>Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, m]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td className="mono">{m.auc.toFixed(3)}</td>
                  <td className="mono">{m.logLoss.toFixed(3)}</td>
                  <td className="mono">{m.brier.toFixed(3)}</td>
                  <td className="mono">{pct(m.accuracy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="model-split">
            <div>
              <div className="eyebrow">Where positioning adds information (held-out AUC)</div>
              <table className="table compact">
                <tbody>
                  {e.byKind.map((k) => (
                    <tr key={k.kind}>
                      <td>{KIND_NAME[k.kind]}</td>
                      <td className="mono dim">{k.n} spawns</td>
                      <td className="mono">
                        {k.pre.auc.toFixed(3)} → {k.setup.auc.toFixed(3)}
                      </td>
                      <td className={`mono ${k.setup.auc - k.pre.auc > 0.01 ? "good" : "dim"}`}>{(k.setup.auc - k.pre.auc >= 0 ? "+" : "") + (k.setup.auc - k.pre.auc).toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <div className="eyebrow">Calibration on held-out games</div>
              <svg viewBox="0 0 220 220" className="calib" role="img" aria-label="Predicted versus observed take rate">
                <line x1="30" y1="190" x2="210" y2="10" className="diag" />
                <line x1="30" y1="190" x2="210" y2="190" className="axis" />
                <line x1="30" y1="190" x2="30" y2="10" className="axis" />
                <polyline points={cal.map((c) => `${30 + c.predicted * 180},${190 - c.observed * 180}`).join(" ")} className="cal-line" />
                {cal.map((c) => (
                  <circle key={c.bin} cx={30 + c.predicted * 180} cy={190 - c.observed * 180} r={4}>
                    <title>
                      predicted {pct(c.predicted)}, observed {pct(c.observed)} ({c.n})
                    </title>
                  </circle>
                ))}
                <text x="120" y="212" textAnchor="middle">predicted</text>
                <text x="12" y="100" textAnchor="middle" transform="rotate(-90 12 100)">
                  observed
                </text>
              </svg>
            </div>
          </div>
          <p className="dim small">
            What it cannot see: vision, wave states, cooldowns, summoner spells and voice comms. Findings are associations from past games, not causes; each is shown only when it clears |z| ≥ 2 against the league with at least 8 spawns.
          </p>
        </div>
      )}
    </section>
  );
}
