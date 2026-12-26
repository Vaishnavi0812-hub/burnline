import { useMemo, useState } from "react";

export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** "3d" unless the user chose 2D before, WebGL is missing, or they prefer reduced motion. */
export function useViewMode(key: string): ["3d" | "2d", (m: "3d" | "2d") => void, boolean] {
  const can = useMemo(() => webglAvailable(), []);
  const [mode, setMode] = useState<"3d" | "2d">(() => {
    if (!can) return "2d";
    const saved = localStorage.getItem(`burnline:view:${key}`);
    return saved === "2d" ? "2d" : "3d";
  });
  const set = (m: "3d" | "2d") => {
    localStorage.setItem(`burnline:view:${key}`, m);
    setMode(m);
  };
  return [can ? mode : "2d", set, can];
}
