import { useId, type ReactNode } from "react";
import { COMMIT_RADIUS, REGION_RADIUS, type Frame } from "@burnline/engine";

/** Summoner's Rift game units -> the 512 px minimap's SVG space (Riot's minimap bounds). */
const MIN_X = -120;
const MIN_Y = -120;
const SPAN_X = 14990;
const SPAN_Y = 15100;
export const MAP_PX = 512;
export const toSvg = (x: number, y: number): [number, number] => [((x - MIN_X) / SPAN_X) * MAP_PX, MAP_PX - ((y - MIN_Y) / SPAN_Y) * MAP_PX];
export const unitsToPx = (u: number) => (u / SPAN_X) * MAP_PX;

const MAP_IMAGE = (version: string) => `https://ddragon.leagueoflegends.com/cdn/${version}/img/map/map11.png`;

/** Positions at time t, interpolated between event frames; jumps (recall, death, teleport) are not smoothed. */
export function interpolate(frames: Frame[], t: number): Frame | null {
  if (!frames.length) return null;
  if (t <= frames[0]!.t) return frames[0]!;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = frames[lo]!;
  const b = frames[hi]!;
  if (t >= b.t) return b;
  const k = (t - a.t) / Math.max(b.t - a.t, 1e-6);
  return {
    t,
    alive: a.alive,
    nw: a.nw,
    pos: a.pos.map((p, i) => {
      const q = b.pos[i]!;
      if (Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!) > 2500) return p;
      return [p[0]! + (q[0]! - p[0]!) * k, p[1]! + (q[1]! - p[1]!) * k];
    }),
  };
}

export function RiftMap({
  version,
  pit,
  children,
  label,
  showRadii = true,
}: {
  version: string;
  pit?: [number, number] | null;
  children?: ReactNode;
  label: string;
  showRadii?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const p = pit ? toSvg(pit[0], pit[1]) : null;
  return (
    <svg className="rift" viewBox={`0 0 ${MAP_PX} ${MAP_PX}`} role="img" aria-label={label}>
      <defs>
        <radialGradient id={`vig${id}`} cx="50%" cy="50%" r="72%">
          <stop offset="60%" stopColor="#07080a" stopOpacity="0" />
          <stop offset="100%" stopColor="#07080a" stopOpacity="0.85" />
        </radialGradient>
        <filter id={`mute${id}`}>
          <feColorMatrix type="saturate" values="0.15" />
          <feComponentTransfer>
            <feFuncR type="linear" slope="0.2" />
            <feFuncG type="linear" slope="0.24" />
            <feFuncB type="linear" slope="0.32" />
          </feComponentTransfer>
        </filter>
      </defs>
      <rect width={MAP_PX} height={MAP_PX} fill="#0b0c0e" />
      {version && <image href={MAP_IMAGE(version)} width={MAP_PX} height={MAP_PX} className="rift-img" />}
      <rect width={MAP_PX} height={MAP_PX} fill={`url(#vig${id})`} />
      {p && showRadii && (
        <g className="pit">
          <circle cx={p[0]} cy={p[1]} r={unitsToPx(REGION_RADIUS)} className="pit-region" />
          <circle cx={p[0]} cy={p[1]} r={unitsToPx(COMMIT_RADIUS)} className="pit-commit" />
          <circle cx={p[0]} cy={p[1]} r={5} className="pit-core" />
        </g>
      )}
      {children}
    </svg>
  );
}
