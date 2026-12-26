import React, { lazy, Suspense, useRef, type ReactNode } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion";

export const HeroScene = lazy(() => import("./HeroScene"));
export const Replay3D = lazy(() => import("./Replay3D"));
export const Formation3D = lazy(() => import("./Formation3D"));
export { useViewMode, webglAvailable } from "./view";

/** Loads a 3D scene on demand; if WebGL or the scene fails, shows the 2D fallback instead. */
export class Scene extends React.Component<{ children: ReactNode; fallback: ReactNode; className?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: Error) {
    console.warn("3D view unavailable, using 2D:", e.message);
  }
  render() {
    if (this.state.failed) return this.props.fallback;
    return (
      <div className={this.props.className ?? "canvas-3d"}>
        <Suspense fallback={<div className="skeleton" style={{ width: "100%", height: "100%" }} />}>{this.props.children}</Suspense>
      </div>
    );
  }
}

/** 2D / 3D switch shown on map panels. */
export function ViewToggle({ mode, onChange }: { mode: "3d" | "2d"; onChange: (m: "3d" | "2d") => void }) {
  return (
    <div className="seg view-toggle" role="group" aria-label="Map view">
      {(["3d", "2d"] as const).map((m) => (
        <button key={m} className={mode === m ? "on" : ""} onClick={() => onChange(m)}>
          {m.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** Card that leans toward the pointer in 3D. */
export function Tilt({ children, className, max = 7, ...rest }: { children: ReactNode; className?: string; max?: number } & React.HTMLAttributes<HTMLDivElement>) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rx = useSpring(useTransform(my, [-0.5, 0.5], [max, -max]), { stiffness: 180, damping: 18 });
  const ry = useSpring(useTransform(mx, [-0.5, 0.5], [-max, max]), { stiffness: 180, damping: 18 });
  const glowX = useTransform(mx, [-0.5, 0.5], ["0%", "100%"]);
  const glowY = useTransform(my, [-0.5, 0.5], ["0%", "100%"]);
  const glow = useTransform([glowX, glowY] as never, ([x, y]: string[]) => `radial-gradient(420px circle at ${x} ${y}, rgba(198,244,50,0.08), transparent 45%)`);
  if (reduced) return <div className={className} {...rest}>{children}</div>;
  return (
    <motion.div
      ref={ref}
      className={className}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      onPointerMove={(e) => {
        const r = ref.current!.getBoundingClientRect();
        mx.set((e.clientX - r.left) / r.width - 0.5);
        my.set((e.clientY - r.top) / r.height - 0.5);
      }}
      onPointerLeave={() => {
        mx.set(0);
        my.set(0);
      }}
      {...(rest as object)}
    >
      <motion.span className="tilt-glow" style={{ background: glow }} aria-hidden />
      {children}
    </motion.div>
  );
}
