import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Champion, EngineWeights } from "@burnline/engine";
import { DEFAULT_WEIGHTS } from "@burnline/engine";
import { api, type Health } from "./api";

interface Toast {
  id: number;
  kind: "error" | "ok" | "info";
  text: string;
}

interface AppState {
  health: Health | null;
  healthError: string | null;
  champions: Champion[];
  championById: Map<string, Champion>;
  version: string;
  weights: EngineWeights;
  setWeights: (w: EngineWeights) => void;
  toasts: Toast[];
  toast: (kind: Toast["kind"], text: string) => void;
  dismiss: (id: number) => void;
}

const Ctx = createContext<AppState | null>(null);

const WEIGHTS_KEY = "burnline.weights.v1";

export function AppProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [champions, setChampions] = useState<Champion[]>([]);
  const [version, setVersion] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [weights, setWeightsState] = useState<EngineWeights>(() => {
    try {
      const raw = localStorage.getItem(WEIGHTS_KEY);
      return raw ? { ...DEFAULT_WEIGHTS, ...JSON.parse(raw) } : DEFAULT_WEIGHTS;
    } catch {
      return DEFAULT_WEIGHTS;
    }
  });

  const toast = useCallback((kind: Toast["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : 3500);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const setWeights = useCallback((w: EngineWeights) => {
    setWeightsState(w);
    localStorage.setItem(WEIGHTS_KEY, JSON.stringify(w));
  }, []);

  useEffect(() => {
    api.health().then(setHealth, (e) => setHealthError(e.message));
    api.champions().then(
      (c) => {
        setChampions(c.champions);
        setVersion(c.version);
      },
      (e) => setHealthError(e.message),
    );
  }, []);

  const championById = useMemo(() => new Map(champions.map((c) => [c.id, c])), [champions]);

  return (
    <Ctx.Provider value={{ health, healthError, champions, championById, version, weights, setWeights, toasts, toast, dismiss }}>
      {children}
    </Ctx.Provider>
  );
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside provider");
  return v;
}

export function iconUrl(version: string, image: string) {
  return `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${image}`;
}

/** Load data with loading / error state. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    return fn().then(
      (d) => {
        setData(d);
        setLoading(false);
        return d;
      },
      (e: Error) => {
        setError(e.message);
        setLoading(false);
        return null;
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, setData, error, loading, reload };
}
