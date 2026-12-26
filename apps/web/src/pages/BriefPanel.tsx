import { useState } from "react";
import { motion } from "framer-motion";
import { isSeriesOver, type Series } from "@burnline/engine";
import { api, type Brief } from "../lib/api";
import { useApp, useLoad } from "../lib/store";
import { ErrorBox, Spinner } from "../components/ui";

export default function BriefPanel({ series }: { series: Series }) {
  const { weights, toast, health } = useApp();
  const latest = useLoad(() => api.latestBrief(series.id), [series.id]);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = brief ?? latest.data;
  const over = isSeriesOver(series);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const b = await api.brief(series.id, weights);
      setBrief(b);
      if (b.note) toast("info", b.note);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copy = () => {
    if (!shown) return;
    const c = shown.content;
    const text = [
      `BURNLINE BRIEF · Game ${shown.gameNumber}`,
      c.headline,
      "",
      c.situation,
      "",
      "PRIORITIES",
      ...c.priorities.map((p, i) => `${i + 1}. ${p.title}: ${p.detail}`),
      "",
      "THREATS",
      ...c.threats.map((t) => `- ${t}`),
      "",
      "BAN PLAN",
      ...c.banPlan.map((b) => `- ${b.champion}: ${b.reason}`),
      "",
      `Note: ${c.caution}`,
    ].join("\n");
    navigator.clipboard.writeText(text).then(() => toast("ok", "Brief copied to clipboard"), () => toast("error", "Clipboard unavailable"));
  };

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 320px", alignItems: "start" }}>
      <div className="card" style={{ minHeight: 300 }}>
        {latest.error && <ErrorBox message={latest.error} onRetry={latest.reload} />}
        {error && <ErrorBox message={error} onRetry={generate} />}
        {!shown && !busy && !latest.loading && (
          <div className="empty" style={{ border: 0 }}>
            <h3>No brief yet</h3>
            <p>Generate a pre-game brief from the current series state, scouting and a quick simulation.</p>
          </div>
        )}
        {busy && (
          <div className="empty" style={{ border: 0 }}>
            <Spinner />
            <p>Simulating the series and writing the brief…</p>
          </div>
        )}
        {shown && !busy && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
            <div className="row between wrap">
              <span className="eyebrow">Pre-game brief · game {shown.gameNumber}</span>
              <span className={`pill ${shown.generator === "claude" ? "sky" : ""}`} title={shown.generator === "claude" ? "Written by Claude from the analysis packet" : "Deterministic template from the same analysis packet"}>
                {shown.generator === "claude" ? `AI · ${shown.model}` : "Deterministic brief"}
              </span>
            </div>
            <h2 className="brief-head">{shown.content.headline}</h2>
            <p className="muted" style={{ fontSize: 15 }}>{shown.content.situation}</p>
            <div style={{ marginTop: 18 }}>
              {shown.content.priorities.map((p, i) => (
                <div className="prio" key={i}>
                  <span className="i">0{i + 1}</span>
                  <div>
                    <h4>{p.title}</h4>
                    <p>{p.detail}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 12 }}>
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Threats</div>
                <ul style={{ margin: 0, paddingLeft: 18, color: "var(--text-2)" }}>
                  {shown.content.threats.map((t) => <li key={t} style={{ marginBottom: 4 }}>{t}</li>)}
                </ul>
              </div>
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Ban plan</div>
                {shown.content.banPlan.length === 0 && <p className="dim">No bans suggested.</p>}
                {shown.content.banPlan.map((b) => (
                  <div key={b.champion} style={{ marginBottom: 6 }}>
                    <strong>{b.champion}</strong> <span className="muted">· {b.reason}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="note-box" style={{ marginTop: 16 }}>{shown.content.caution}</div>
            {shown.packet !== undefined && (
              <details style={{ marginTop: 14 }}>
                <summary className="dim" style={{ cursor: "pointer" }}>Show the analysis packet this brief was written from</summary>
                <pre className="textarea" style={{ maxHeight: 360, overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(shown.packet, null, 2)}</pre>
              </details>
            )}
          </motion.div>
        )}
      </div>
      <div className="card">
        <h3 className="display" style={{ marginTop: 0 }}>Generate</h3>
        <p className="muted" style={{ fontSize: 13 }}>
          Burnline computes scouting, recommendations and a 150-run simulation, then writes the brief from that packet only. With Anthropic credentials, Claude writes it; otherwise a deterministic template uses the same numbers.
        </p>
        <div className={`pill ${health?.ai.available ? "ok" : "off"}`} style={{ marginBottom: 14 }}>
          <span className="dot" /> {health?.ai.available ? "Claude available" : "Template mode"}
        </div>
        <div className="stack">
          <button className="btn primary" onClick={generate} disabled={busy || over}>
            {busy ? <Spinner /> : "✦"} Generate brief
          </button>
          <button className="btn" onClick={copy} disabled={!shown}>Copy as text</button>
        </div>
        {over && <p className="dim" style={{ fontSize: 12 }}>Series decided: briefs are for upcoming games.</p>}
      </div>
    </div>
  );
}
