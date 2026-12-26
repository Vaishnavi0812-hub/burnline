import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { seriesScore, type Series, type Team } from "@burnline/engine";
import { api } from "../lib/api";
import { useLoad } from "../lib/store";
import { ErrorBox, Skeleton } from "../components/ui";
import DraftBoard from "./DraftBoard";
import SeriesPlan from "./SeriesPlan";
import Scouting from "./Scouting";
import BriefPanel from "./BriefPanel";
import SeriesSetups from "./SeriesSetups";

const TABS = [
  { k: "draft", l: "Draft board" },
  { k: "plan", l: "Series plan" },
  { k: "scout", l: "Scouting" },
  { k: "setups", l: "Objective setups" },
  { k: "brief", l: "Brief" },
] as const;
type TabKey = (typeof TABS)[number]["k"];

export default function SeriesWorkspace() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as TabKey) || "draft";
  const data = useLoad(async () => {
    const s = await api.series(id);
    const [a, b] = await Promise.all([api.team(s.teamAId), api.team(s.teamBId)]);
    return { series: s, teams: [a, b] as Team[] };
  }, [id]);
  const [gameNumber, setGameNumber] = useState<number | null>(null);

  const series = data.data?.series;
  useEffect(() => {
    if (series) setGameNumber(series.games.length ? series.games[series.games.length - 1]!.number : null);
  }, [series?.games.length, series?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data.error) return <ErrorBox message={data.error} onRetry={data.reload} />;
  if (!data.data || !series) return <div className="stack"><Skeleton h={80} /><Skeleton h={520} /></div>;
  const teams = data.data.teams;
  const [us, them] = teams as [Team, Team];
  const score = seriesScore(series);
  const onSeries = (s: Series) => data.setData({ series: s, teams });
  const demo = teams.some((t) => t.source === "demo");

  return (
    <div>
      <div className="row between wrap" style={{ marginBottom: 10 }}>
        <Link to="/series" className="dim" style={{ fontSize: 13 }}>← All series</Link>
        <div className="row">
          {demo && <span className="pill demo" title="These rosters are invented for demonstration">Fictional demo rosters</span>}
          <span className="pill">Bo{series.bestOf}</span>
          <span className="pill sky">{series.fearless === "off" ? "Standard draft" : `${series.fearless[0]!.toUpperCase()}${series.fearless.slice(1)} Fearless`}</span>
        </div>
      </div>
      <div className="series-head">
        <div className="team-badge">
          <span className="team-tag us">{us.tag}</span>
          <div>
            <div className="team-name">{us.name}</div>
            <div className="eyebrow">us · team A</div>
          </div>
        </div>
        <div className="scoreboard">
          <motion.div className="score" key={`${score[us.id]}-${score[them.id]}`} initial={{ scale: 1.15, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }}>
            {score[us.id] ?? 0}<span className="sep">:</span>{score[them.id] ?? 0}
          </motion.div>
          <div className="eyebrow">first to {Math.floor(series.bestOf / 2) + 1}</div>
        </div>
        <div className="team-badge right">
          <div>
            <div className="team-name">{them.name}</div>
            <div className="eyebrow">opponent</div>
          </div>
          <span className="team-tag them">{them.tag}</span>
        </div>
      </div>

      <div className="game-strip">
        {Array.from({ length: series.bestOf }).map((_, i) => {
          const g = series.games[i];
          if (!g) return <span key={i} className="game-chip future">G{i + 1}</span>;
          const won = g.winnerTeamId === us.id;
          return (
            <button
              key={i}
              className={`game-chip ${gameNumber === g.number && tab === "draft" ? "on" : ""}`}
              onClick={() => {
                setGameNumber(g.number);
                setParams({ tab: "draft" });
              }}
            >
              G{g.number}
              {g.winnerTeamId ? <span className={`res ${won ? "w" : "l"}`}>{won ? "W" : "L"}</span> : <span className="res">{g.actions.length}/20</span>}
            </button>
          );
        })}
      </div>

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} className={tab === t.k ? "on" : ""} onClick={() => setParams({ tab: t.k })}>
            {t.l}
            {tab === t.k && <motion.span layoutId="tab-underline" className="underline" />}
          </button>
        ))}
      </div>

      {tab === "draft" && <DraftBoard series={series} teams={teams} gameNumber={gameNumber} onSeries={onSeries} />}
      {tab === "plan" && <SeriesPlan series={series} teams={teams} />}
      {tab === "scout" && <Scouting series={series} teams={teams} />}
      {tab === "setups" && <SeriesSetups series={series} />}
      {tab === "brief" && <BriefPanel series={series} />}
    </div>
  );
}
