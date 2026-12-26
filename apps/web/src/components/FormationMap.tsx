import { useMemo, useState } from "react";
import { ROLE_NAMES } from "@burnline/engine";
import type { Formation } from "../lib/api";
import { RiftMap, toSvg } from "./RiftMap";
import { Formation3D, Scene, useViewMode, ViewToggle } from "./cinema";

const ROLE_LETTER = ["T", "J", "M", "B", "S"];

/**
 * Every position a team's players held at one moment of every instance of an
 * objective, coloured by whether the team took it. Role is shown by letter and
 * by the filter, never by colour alone.
 */
export function FormationMap({ formation, version }: { formation: Formation; version: string }) {
  const [role, setRole] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<"all" | "won" | "lost">("all");
  const [hover, setHover] = useState<number | null>(null);

  const pts = useMemo(
    () =>
      formation.points
        .map((p, i) => ({ ...p, i }))
        .filter((p) => (role === null || p.role === role) && (outcome === "all" || (outcome === "won") === p.won)),
    [formation, role, outcome],
  );
  const won = pts.filter((p) => p.won).length;
  const committedShare = pts.length ? pts.filter((p) => p.committed).length / pts.length : 0;
  const h = hover !== null ? formation.points[hover] : null;

  // Density of positions on a 32 x 32 grid (one sequential hue), used when all roles are shown.
  const CELLS = 56;
  const [view, setView, can3d] = useViewMode("formation");
  const [hoverCount, setHoverCount] = useState<number | null>(null);
  const density = useMemo(() => {
    const grid = new Array(CELLS * CELLS).fill(0);
    for (const p of pts) {
      const [x, y] = toSvg(p.x, p.y);
      const cx = Math.min(CELLS - 1, Math.max(0, Math.floor((x / 512) * CELLS)));
      const cy = Math.min(CELLS - 1, Math.max(0, Math.floor((y / 512) * CELLS)));
      grid[cy * CELLS + cx]++;
    }
    return { grid, max: Math.max(1, ...grid) };
  }, [pts]);
  const heat = useMemo(() => {
    if (role !== null) return null;
    const grid = new Array(CELLS * CELLS).fill(0);
    for (const p of pts) {
      const [x, y] = toSvg(p.x, p.y);
      const cx = Math.min(CELLS - 1, Math.max(0, Math.floor((x / 512) * CELLS)));
      const cy = Math.min(CELLS - 1, Math.max(0, Math.floor((y / 512) * CELLS)));
      grid[cy * CELLS + cx]++;
    }
    const max = Math.max(1, ...grid);
    return { grid, max };
  }, [pts, role]);

  const map2d = (
        <RiftMap version={version} pit={formation.pit} label={`${formation.team} player positions around ${formation.kind}`}>
          {heat && (
            <g className="heat-layer" filter="url(#heatblur)">
              <defs>
                <filter id="heatblur" x="-10%" y="-10%" width="120%" height="120%">
                  <feGaussianBlur stdDeviation="5" />
                </filter>
              </defs>
              {heat.grid.map((c, i) =>
                c === 0 ? null : (
                  <rect
                    key={i}
                    x={(i % CELLS) * (512 / CELLS)}
                    y={Math.floor(i / CELLS) * (512 / CELLS)}
                    width={512 / CELLS}
                    height={512 / CELLS}
                    fill={outcome === "lost" ? "var(--series-them)" : "var(--series-us)"}
                    opacity={Math.min(1, 1.1 * Math.pow(c / heat.max, 0.6))}
                  >
                    <title>{c} positions</title>
                  </rect>
                ),
              )}
            </g>
          )}
          <g>
            {role !== null && pts.map((p) => {
              const [x, y] = toSvg(p.x, p.y);
              return (
                <g
                  key={p.i}
                  className={`fdot ${p.won ? "won" : "lost"}`}
                  transform={`translate(${x} ${y})`}
                  onMouseEnter={() => setHover(p.i)}
                  onMouseLeave={() => setHover(null)}
                >
                  <circle r={4.5} />
                  {pts.length < 500 && (
                    <text dy="2" textAnchor="middle">
                      {ROLE_LETTER[p.role]}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          {h && (() => {
            const [x, y] = toSvg(h.x, h.y);
            return (
              <g className="map-tip" transform={`translate(${Math.min(x + 8, 380)} ${Math.max(y - 30, 8)})`} pointerEvents="none">
                <rect width="124" height="34" rx="6" />
                <text x="8" y="14">{ROLE_NAMES[h.role]} · {h.side} side</text>
                <text x="8" y="27" className="sub">{h.won ? "objective taken" : "objective lost"}{h.committed ? " · at the pit" : ""}</text>
              </g>
            );
          })()}
        </RiftMap>
  );

  return (
    <div className="formation">
      <div className="map-toolbar">
        <div className="chips" role="group" aria-label="Filter by role">
          <button className={`chip ${role === null ? "on" : ""}`} onClick={() => setRole(null)}>
            All roles
          </button>
          {ROLE_NAMES.map((r, i) => (
            <button key={r} className={`chip ${role === i ? "on" : ""}`} onClick={() => setRole(role === i ? null : i)}>
              <span className="role-letter">{ROLE_LETTER[i]}</span> {r}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Filter by outcome">
          {(["all", "won", "lost"] as const).map((o) => (
            <button key={o} className={outcome === o ? "on" : ""} onClick={() => setOutcome(o)}>
              {o === "all" ? "All" : o === "won" ? "Taken" : "Lost"}
            </button>
          ))}
        </div>
      </div>
      <div className="map-wrap">
        {can3d && <ViewToggle mode={view} onChange={setView} />}
        {view === "3d" && formation.pit ? (
          <Scene className="canvas-3d" fallback={map2d}>
            <Formation3D version={version} pit={formation.pit as [number, number]} grid={density.grid} cells={CELLS} max={density.max} color={outcome === "lost" ? "#ec3f86" : "#7aad0c"} onHover={setHoverCount} />
          </Scene>
        ) : (
          map2d
        )}
        {view === "3d" && formation.pit && <div className="hint-3d">{hoverCount !== null ? `${hoverCount} positions in this cell` : "column height = how often a player stood there · drag to orbit"}</div>}
      </div>
      <div className="legend">
        {heat ? (
          <span>
            <span className="heat-scale" /> Density of player positions{outcome === "all" ? "" : outcome === "won" ? " when taken" : " when lost"} ({pts.length}) · pick a role to see individual positions
          </span>
        ) : (
          <>
            <span><span className="sw" style={{ background: "var(--series-us)" }} /> Objective taken ({won})</span>
            <span><span className="sw" style={{ background: "var(--series-them)" }} /> Objective lost ({pts.length - won})</span>
          </>
        )}
        <span className="dim">
          {formation.instances} spawns · {Math.round(committedShare * 100)}% of shown positions inside the pit circle
        </span>
      </div>
    </div>
  );
}
