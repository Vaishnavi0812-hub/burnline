import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { Champion, Recommendation, Tier } from "@burnline/engine";
import { iconUrl, useApp } from "../lib/store";

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="#0c1322" stroke="rgba(148,170,205,0.25)" />
      <path d="M7 21 L16 8 L25 21" stroke="#38bdf8" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9.5 25 H22.5" stroke="#fb923c" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export function ChampIcon({
  id,
  size = 44,
  state,
  title,
}: {
  id: string;
  size?: number;
  state?: "burned" | "banned" | "plain";
  title?: string;
}) {
  const { championById, version } = useApp();
  const c = championById.get(id);
  const [failed, setFailed] = useState(false);
  const label = c?.name ?? id;
  return (
    <span className={`champ ${state ?? ""}`} style={{ width: size, height: size, borderRadius: size > 40 ? 10 : 8 }} title={title ?? label}>
      {c && version && !failed ? (
        <img src={iconUrl(version, c.image)} alt={label} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="fallback">{label.slice(0, 2)}</span>
      )}
    </span>
  );
}

export function TierBadge({ tier, onClick }: { tier: Tier; onClick?: () => void }) {
  return (
    <span className={`tier ${tier}`} onClick={onClick} role={onClick ? "button" : undefined} title={onClick ? "Click to change tier" : `${tier} tier`}>
      {tier}
    </span>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} className={`toast ${t.kind}`} initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 30 }}>
            <span>{t.kind === "error" ? "⚠" : t.kind === "ok" ? "✓" : "ℹ"}</span>
            <span>{t.text}</span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss">
              ✕
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function Modal({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="modal-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div className="modal" role="dialog" aria-modal initial={{ y: 16, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 10, opacity: 0 }} onMouseDown={(e) => e.stopPropagation()}>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Spinner() {
  return <span className="spinner" aria-label="Loading" />;
}

export function Skeleton({ h = 120 }: { h?: number }) {
  return <div className="skeleton" style={{ height: h }} />;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-box row between">
      <span>{message}</span>
      {onRetry && (
        <button className="btn sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

/** Floating tooltip that follows the cursor. */
export function useTooltip() {
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  const bind = (content: ReactNode) => ({
    onMouseMove: (e: React.MouseEvent) => setTip({ x: e.clientX + 14, y: e.clientY + 14, content }),
    onMouseLeave: () => setTip(null),
  });
  const node = tip ? (
    <div className="tooltip" style={{ left: Math.min(tip.x, window.innerWidth - 280), top: tip.y }}>
      {tip.content}
    </div>
  ) : null;
  return { bind, node };
}

export const COMPONENT_META = [
  { key: "now", label: "Comfort now", color: "var(--c-now)", sign: 1 },
  { key: "denyNow", label: "Deny this game", color: "var(--c-deny)", sign: 1 },
  { key: "denyFuture", label: "Deny rest of series", color: "var(--c-deny-future)", sign: 1 },
  { key: "futureCost", label: "Our future cost", color: "var(--c-cost)", sign: -1 },
] as const;

/**
 * Diverging decomposition of a recommendation score: positive contributions extend right of the zero
 * axis, our future cost extends left. Weighted exactly as the engine scores it.
 */
export function Decomposition({ rec, weights, scale = 2 }: { rec: Recommendation; weights: { denyNow: number; denyFuture: number; futureCost: number }; scale?: number }) {
  const c = rec.components;
  const parts =
    rec.type === "pick"
      ? [
          { k: "now", v: c.now, color: "var(--c-now)" },
          { k: "denyNow", v: weights.denyNow * c.denyNow, color: "var(--c-deny)" },
          { k: "denyFuture", v: weights.denyFuture * c.denyFuture, color: "var(--c-deny-future)" },
        ]
      : [{ k: "denyNow", v: c.denyNow, color: "var(--c-deny)" }];
  const neg = rec.type === "pick" ? weights.futureCost * c.futureCost : c.selfCost;
  const zero = 28; // % position of zero axis
  const unit = (100 - zero) / scale;
  let x = zero;
  return (
    <div className="decomp" aria-hidden>
      {neg > 0 && <div className="seg" style={{ left: `${zero - Math.min(neg * unit, zero)}%`, width: `${Math.min(neg * unit, zero) - 0.4}%`, background: "var(--c-cost)" }} />}
      {parts.map((p) => {
        if (p.v <= 0.001) return null;
        const w = Math.min(p.v * unit, 100 - x);
        const el = <div key={p.k} className="seg" style={{ left: `calc(${x}% + 1px)`, width: `calc(${w}% - 2px)`, background: p.color }} />;
        x += w;
        return el;
      })}
      <div className="axis" style={{ left: `${zero}%` }} />
    </div>
  );
}

/** Searchable champion picker (combobox). */
export function ChampionPicker({ onPick, exclude, placeholder = "Add champion…" }: { onPick: (c: Champion) => void; exclude?: Set<string>; placeholder?: string }) {
  const { champions } = useApp();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const n = q.toLowerCase().replace(/[^a-z]/g, "");
    return champions.filter((c) => !exclude?.has(c.id) && (!n || c.name.toLowerCase().replace(/[^a-z]/g, "").includes(n))).slice(0, 40);
  }, [q, champions, exclude]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const pick = (c: Champion) => {
    onPick(c);
    setQ("");
    setHl(0);
  };
  return (
    <div className="picker" ref={ref}>
      <input
        className="input"
        style={{ width: 180, height: 32 }}
        placeholder={placeholder}
        value={q}
        aria-label={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHl(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setHl((h) => Math.min(h + 1, list.length - 1));
          else if (e.key === "ArrowUp") setHl((h) => Math.max(h - 1, 0));
          else if (e.key === "Enter" && list[hl]) {
            e.preventDefault();
            pick(list[hl]!);
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && list.length > 0 && (
        <div className="picker-menu">
          {list.map((c, i) => (
            <button key={c.id} className={i === hl ? "hl" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}>
              <ChampIcon id={c.id} size={24} />
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function pct(v: number, digits = 0) {
  return `${(v * 100).toFixed(digits)}%`;
}
