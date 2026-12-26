import { useEffect, useMemo, useRef, useState } from "react";
import { presence, ROLE_NAMES, type MapSide } from "@burnline/engine";
import type { SetupInstance } from "../lib/api";
import { useApp } from "../lib/store";
import { iconUrl } from "../lib/store";
import { interpolate, RiftMap, toSvg } from "./RiftMap";
import { Replay3D, Scene, useViewMode, ViewToggle } from "./cinema";

const DRIVER_LABEL: Record<string, string> = {
  goldShare: "Gold lead",
  goldDiffK: "Gold lead",
  aliveDiff: "Players alive",
  soulPoint: "Soul point",
  dragonDiff: "Dragons taken",
  committedDiff: "Players at the pit",
  regionDiff: "Players nearby",
  distanceAdvK: "Closer to the pit",
};
const driverLabel = (f: string) => DRIVER_LABEL[f] ?? (f.startsWith("side:") ? "Map side" : f);

export const KIND_NAME: Record<string, string> = {
  grubs: "Void Grubs",
  dragon: "Dragon",
  herald: "Rift Herald",
  atakhan: "Atakhan",
  baron: "Baron Nashor",
  elder: "Elder Dragon",
};

function npcName(npc: string) {
  if (npc === "voidGrub") return "Void Grubs";
  return npc
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .replace("Drake", "Drake");
}

const fmtClock = (s: number) => `${s < 0 ? "-" : ""}${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, "0")}`;

/** Replays one objective: ten champions moving on the Rift from 90 s before the spawn to the take. */
export function SetupReplay({ inst, focus, onClose }: { inst: SetupInstance; focus: MapSide; onClose: () => void }) {
  const { version, championById, champions } = useApp();
  const frames = inst.frames;
  const t0 = frames[0]?.t ?? inst.spawnAt - 90;
  const t1 = frames[frames.length - 1]?.t ?? inst.spawnAt;
  const [t, setT] = useState(inst.spawnAt - 45);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(6);
  const raf = useRef<number>(0);
  const last = useRef<number | null>(null);

  useEffect(() => {
    setT(Math.max(t0, inst.spawnAt - 45));
    setPlaying(true);
  }, [inst, t0]);

  useEffect(() => {
    if (!playing) return;
    const step = (now: number) => {
      if (last.current !== null) {
        const dt = ((now - last.current) / 1000) * speed;
        setT((cur) => {
          const nx = cur + dt;
          if (nx >= t1) {
            setPlaying(false);
            return t1;
          }
          return nx;
        });
      }
      last.current = now;
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf.current);
      last.current = null;
    };
  }, [playing, speed, t1]);

  // GRID uses display names; Data Dragon ids differ (Kai'Sa -> Kaisa, Wukong -> MonkeyKing).
  const champByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of champions) m.set(c.name.toLowerCase().replace(/[^a-z]/g, ""), c.id);
    return m;
  }, [champions]);
  const roster = [...inst.blue.players, ...inst.red.players];
  const champIds = roster.map((p) => champByName.get(p.champion.toLowerCase().replace(/[^a-z]/g, "")) ?? "");

  const [view, setView, can3d] = useViewMode("replay");
  const icons = champIds.map((id) => {
    const c = id ? championById.get(id) : undefined;
    return c && version ? iconUrl(version, c.image) : null;
  });
  const names = roster.map((p) => p.name.trim());

  const f = interpolate(frames, t);
  const pb = f ? presence(f, "blue", inst.pit) : null;
  const pr = f ? presence(f, "red", inst.pit) : null;
  const val = inst.value[focus];
  const focusTeam = focus === "blue" ? inst.blue : inst.red;
  const otherTeam = focus === "blue" ? inst.red : inst.blue;
  const kills = inst.kills.filter((k) => k.t <= t && k.t > t - 6);

  // Merge the two gold features into one driver for readability.
  const drivers = useMemo(() => {
    if (!val) return [];
    const m = new Map<string, number>();
    for (const d of val.drivers) m.set(driverLabel(d.feature), (m.get(driverLabel(d.feature)) ?? 0) + d.logit);
    return [...m.entries()].map(([label, logit]) => ({ label, logit })).sort((a, b) => Math.abs(b.logit) - Math.abs(a.logit));
  }, [val]);

  const pctOf = (v: number) => `${((v - t0) / Math.max(t1 - t0, 1)) * 100}%`;
  const outcome = inst.taker ? (inst.taker === focus ? `${focusTeam.name} took it` : `${otherTeam.name} took it`) : "Not taken";

  const map2d = () => (
          <RiftMap version={version} pit={inst.pit} label={`Replay of ${npcName(inst.npc)} setup`}>
            {f &&
              f.pos.map((p, i) => {
                const [x, y] = toSvg(p[0]!, p[1]!);
                const side = i < 5 ? "blue" : "red";
                const dead = !f.alive[i];
                const c = champIds[i] ? championById.get(champIds[i]!) : undefined;
                return (
                  <g key={i} transform={`translate(${x} ${y})`} className={`token ${side} ${dead ? "dead" : ""} ${side === focus ? "focus" : ""}`}>
                    <title>
                      {roster[i]?.name} · {roster[i]?.champion} · {ROLE_NAMES[i % 5]}
                    </title>
                    <clipPath id={`clip${i}`}>
                      <circle r="10" />
                    </clipPath>
                    {c && version ? (
                      <image href={iconUrl(version, c.image)} x="-10" y="-10" width="20" height="20" clipPath={`url(#clip${i})`} />
                    ) : (
                      <circle r="10" className="token-fill" />
                    )}
                    <circle r="10.5" className="ring" />
                  </g>
                );
              })}
            {kills.map((k, i) => {
              const [x, y] = toSvg(k.x, k.y);
              return (
                <g key={i} transform={`translate(${x} ${y})`} className="kill-mark">
                  <path d="M-5 -5 L5 5 M5 -5 L-5 5" />
                </g>
              );
            })}
          </RiftMap>
  );

  return (
    <div className="replay">
      <div className="replay-head">
        <div>
          <div className="eyebrow">
            {inst.event} · {inst.stage} · Game {inst.summary.gameNumber} · patch {inst.patch}
          </div>
          <h3 className="display">
            {npcName(inst.npc)} at {fmtClock(inst.spawnAt)}{" "}
            <span className={`outcome ${inst.taker === focus ? "w" : "l"}`}>{outcome}{inst.split ? ` (${inst.split[0]}–${inst.split[1]})` : ""}</span>
          </h3>
        </div>
        <button className="btn ghost" onClick={onClose}>
          Back to formation
        </button>
      </div>
      <div className="replay-body">
        <div className="map-wrap">
          {can3d && <ViewToggle mode={view} onChange={setView} />}
          {view === "3d" ? (
            <Scene className="canvas-3d" fallback={<div>{map2d()}</div>}>
              <Replay3D version={version} frames={frames} t={t} spawnAt={inst.spawnAt} pit={inst.pit} kills={inst.kills} icons={icons} names={names} focus={focus} playing={playing} />
            </Scene>
          ) : (
            map2d()
          )}
          {view === "3d" && <div className="hint-3d">drag to orbit · scroll to zoom · right-drag to pan</div>}
          <div className="clock mono">
            {fmtClock(t)} <span className="dim">({t < inst.spawnAt ? `spawn in ${Math.ceil(inst.spawnAt - t)}s` : `${Math.floor(t - inst.spawnAt)}s after spawn`})</span>
          </div>
        </div>
        <aside className="replay-side">
          <div className="presence-row">
            <div className={`presence blue ${focus === "blue" ? "focus" : ""}`}>
              <div className="eyebrow">{inst.blue.name}</div>
              <div className="big mono">{pb?.committed ?? 0}</div>
              <div className="dim">at the pit · {pb?.region ?? 0} nearby</div>
            </div>
            <div className={`presence red ${focus === "red" ? "focus" : ""}`}>
              <div className="eyebrow">{inst.red.name}</div>
              <div className="big mono">{pr?.committed ?? 0}</div>
              <div className="dim">at the pit · {pr?.region ?? 0} nearby</div>
            </div>
          </div>
          {val && (
            <div className="xobj">
              <div className="eyebrow">Expected control for {focusTeam.name}</div>
              <div className="xobj-row">
                <div>
                  <div className="dim">60 s before spawn</div>
                  <div className="mono big">{Math.round(val.xPre * 100)}%</div>
                </div>
                <div className="arrow" aria-hidden>
                  →
                </div>
                <div>
                  <div className="dim">at the spawn</div>
                  <div className="mono big">{Math.round(val.xSetup * 100)}%</div>
                </div>
                <div>
                  <div className="dim">result</div>
                  <div className={`mono big ${val.actual ? "good" : "bad"}`}>{val.actual ? "Taken" : "Lost"}</div>
                </div>
              </div>
              <div className="drivers">
                {drivers.map((d) => (
                  <div key={d.label} className="driver">
                    <span>{d.label}</span>
                    <span className="driver-bar">
                      <span className={d.logit >= 0 ? "pos" : "neg"} style={{ width: `${Math.min(Math.abs(d.logit) * 60, 50)}%`, [d.logit >= 0 ? "left" : "right"]: "50%" } as React.CSSProperties} />
                    </span>
                    <span className="mono dim">{d.logit >= 0 ? "+" : "−"}{Math.abs(d.logit).toFixed(2)}</span>
                  </div>
                ))}
              </div>
              <p className="dim small">Contributions to the at-spawn estimate, in log-odds. Model: logistic regression on positions and state, evaluated on held-out 2026 games.</p>
            </div>
          )}
          <div className="roster-mini">
            {[inst.blue, inst.red].map((team, s) => (
              <div key={team.teamId} className={`rm ${s === 0 ? "blue" : "red"}`}>
                {team.players.map((p, r) => {
                  const i = s * 5 + r;
                  const atPit = (s === 0 ? pb : pr)?.present.includes(r);
                  return (
                    <div key={p.id} className={`rm-row ${f && !f.alive[i] ? "dead" : ""}`}>
                      <span className="role-letter">{"TJMBS"[r]}</span>
                      <span className="rm-name">{p.name.trim()}</span>
                      <span className="dim">{p.champion}</span>
                      {atPit && <span className="at-pit">pit</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>
      </div>
      <div className="timeline">
        <button className="btn icon" onClick={() => (t >= t1 ? (setT(t0), setPlaying(true)) : setPlaying(!playing))} aria-label={playing ? "Pause" : "Play"}>
          {playing ? "❚❚" : "▶"}
        </button>
        <div className="track">
          <input type="range" min={t0} max={t1} step={0.5} value={t} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} aria-label="Replay time" />
          <span className="mark spawn" style={{ left: pctOf(inst.spawnAt) }} title="Spawn">
            spawn
          </span>
          {inst.takenAt !== null && inst.takenAt <= t1 && (
            <span className="mark take" style={{ left: pctOf(inst.takenAt) }} title="Taken">
              taken
            </span>
          )}
          {inst.kills.map((k, i) => (
            <span key={i} className={`kmark ${k.victim < 5 ? "blue" : "red"}`} style={{ left: pctOf(k.t) }} title={`${roster[k.victim]?.name} died at ${fmtClock(k.t)}`} />
          ))}
        </div>
        <div className="seg" role="group" aria-label="Playback speed">
          {[3, 6, 12].map((s) => (
            <button key={s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
