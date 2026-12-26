import { useMemo } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { applyAction, buildContext, createNextGame, DEFAULT_WEIGHTS, DEMO_TEAMS, legalChampions, nextStep, recommend, sideTeam, type Series } from "@burnline/engine";
import { useApp } from "../lib/store";
import { ChampIcon } from "../components/ui";

/** Run the real engine on the fictional demo rosters: a full hard-Fearless Bo5, both sides auto-drafting. */
function useDemoLedger() {
  const { champions } = useApp();
  return useMemo(() => {
    if (!champions.length) return [];
    const all = champions.map((c) => c.id);
    const s: Series = { id: "x", name: "", teamAId: DEMO_TEAMS[0]!.id, teamBId: DEMO_TEAMS[1]!.id, bestOf: 5, fearless: "hard", games: [], createdAt: "" };
    const rows: string[][] = [];
    for (let n = 1; n <= 5; n++) {
      let g = createNextGame(s);
      s.games.push(g);
      while (g.actions.length < 20) {
        const r = recommend(buildContext(s, g, DEMO_TEAMS, DEFAULT_WEIGHTS), 1)[0];
        const step = nextStep(g)!;
        // Pools exhausted: an off-pool pick, exactly what happens to real teams deep in a Fearless Bo5
        const fallback = step.type === "pick" && !r ? legalChampions(s, g, sideTeam(g, step.side), all)[0] ?? "" : "";
        g = applyAction(s, g, { championId: r?.championId ?? fallback, role: r?.role });
        s.games[n - 1] = g;
      }
      s.games[n - 1] = { ...g, winnerTeamId: n % 2 ? s.teamBId : s.teamAId };
      rows.push(g.actions.filter((a) => a.type === "pick").map((a) => a.championId));
    }
    return rows;
  }, [champions]);
}

export default function Landing() {
  const rows = useDemoLedger();
  return (
    <div>
      <section className="hero">
        <div>
          <span className="pill sky">League of Legends · Fearless Draft</span>
          <h1>
            Every pick burns.
            <br />
            <span className="grad">Plan the whole series.</span>
          </h1>
          <p className="lead">
            Under Fearless Draft a champion played in game one is gone for the rest of the series, for both teams. Burnline is the coaching staff's war room for
            that economy: it prices every pick against the games still to come, simulates how pools erode, and shows which comfort picks the opponent can steal.
          </p>
          <div className="row wrap">
            <Link to="/series/demo-series" className="btn primary lg">
              Open the demo series →
            </Link>
            <Link to="/teams" className="btn lg">
              Set up your roster
            </Link>
          </div>
          <p className="dim" style={{ fontSize: 12, marginTop: 14 }}>
            Demo rosters are fictional. Plug in your own pools, CSV, or official GRID data.
          </p>
        </div>
        <motion.div className="ledger-visual" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <div className="row between" style={{ marginBottom: 14 }}>
            <span className="eyebrow">Burn ledger · engine-drafted Bo5</span>
            <span className="pill demo">fictional teams</span>
          </div>
          {rows.map((picks, gi) => (
            <div className="lv-row" key={gi}>
              <span className="lv-label">GAME {gi + 1}</span>
              {picks.map((c, i) => (
                <motion.div key={c + i} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.25 + gi * 0.35 + i * 0.03 }}>
                  <ChampIcon id={c} size={34} state={gi < rows.length - 1 ? "burned" : "plain"} />
                </motion.div>
              ))}
            </div>
          ))}
          <p className="dim" style={{ fontSize: 12, margin: "12px 0 0" }}>
            Ash = burned for both teams in every later game. By game five, 40 champions are off the table.
          </p>
        </motion.div>
      </section>

      <section className="pillars">
        {[
          {
            n: "01",
            t: "Live draft board",
            d: "Run the draft in real time. Each recommendation is broken into comfort now, what it denies the opponent, and what it costs your future games, so you can see why it ranks where it does.",
          },
          {
            n: "02",
            t: "Series plan",
            d: "Monte Carlo simulation of the remaining games: pool runway per player, exhaustion risk by game, and the comfort picks most likely to be stolen before you use them.",
          },
          {
            n: "03",
            t: "Scouting & brief",
            d: "Find the opponent's single-champion dependencies, flex threats and denial targets, then generate a pre-game brief grounded only in the computed analysis.",
          },
        ].map((p, i) => (
          <motion.div key={p.n} className="card pillar" initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.08 }}>
            <span className="num">{p.n}</span>
            <h3>{p.t}</h3>
            <p>{p.d}</p>
          </motion.div>
        ))}
      </section>

      <section className="card" style={{ marginBottom: 24 }}>
        <div className="card-title">
          <h3>How a pick is priced</h3>
          <span className="eyebrow">transparent, tunable weights</span>
        </div>
        <div className="equation">
          score = <span className="t-now">comfort now</span> + α·<span className="t-deny">deny this game</span> + β·<span className="t-df">deny rest of series</span> − γ·
          <span className="t-cost">our future cost</span>
        </div>
        <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
          Future terms are weighted by the probability each later game is actually played (a Bo5 game five happens 37.5% of the time at even odds). Burning a
          champion costs what it removes from a player's best remaining options, so a deep pool makes a burn cheap and a shallow one makes it expensive.
        </p>
      </section>
    </div>
  );
}
