import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { api } from "../lib/api";
import { useApp, useLoad } from "../lib/store";
import { ChampIcon } from "../components/ui";

/** "Karmine Corp" → "KC", "Cloud9" → "Cloud9". */
const short = (name: string) => (name.includes(" ") ? name.split(" ").map((w) => w[0]).join("").slice(0, 3).toUpperCase() : name.slice(0, 6));

export default function Landing() {
  const ledger = useLoad(() => api.proLedger("Cloud9"), []);
  const l = ledger.data;
  const { health } = useApp();
  const gridGames = health?.setups.available ? health.setups.games?.toLocaleString() : null;
  const proGames = health?.pro.available ? health.pro.games?.toLocaleString() : null;
  return (
    <div>
      <section className="hero">
        <div>
          <span className="pill sky">League of Legends · pro coaching staff</span>
          <h1>
            Scout the setup,
            <br />
            <span className="grad">not just the scoreboard.</span>
          </h1>
          <p className="lead">
            Objective stats tell you who took the dragon. Burnline shows how many players each team had at the pit when it spawned, who was missing, and how
            much that positioning was worth, from official GRID positional data{gridGames ? ` across ${gridGames} pro games` : ""}. Then it carries that scouting into a Fearless Draft
            planner that prices every pick against the games still to come.
          </p>
          <div className="row wrap">
            <Link to="/setups" className="btn primary lg">
              Scout objective setups →
            </Link>
            <Link to="/series/c9-vs-tl" className="btn lg">
              Plan C9 vs TL Fearless Bo5
            </Link>
          </div>
          <p className="dim" style={{ fontSize: 12, marginTop: 14 }}>
            Built on real data{gridGames ? `: ${gridGames} pro games of official GRID positional feeds` : ""}{proGames ? ` and ${proGames} public pro drafts` : ""}. Nothing in the analysis is simulated.
          </p>
        </div>
        <motion.div className="ledger-visual" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <div className="row between" style={{ marginBottom: 14 }}>
            <span className="eyebrow">Burn ledger · {l ? l.tournament : "real pro series"}</span>
            <span className="pill ok">real draft</span>
          </div>
          {l?.games.map((g) => {
            const blueWon = g.winner === "blue";
            return (
              <div className="lv-row" key={g.game} title={`Game ${g.game}: ${g.blue} (blue) vs ${g.red} (red), ${blueWon ? g.blue : g.red} won`}>
                <span className="lv-label">GAME {g.game}</span>
                {g.picks.map((c, i) => (
                  <motion.div key={c} className={i === 5 ? "lv-split" : undefined} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.25 + (g.game - 1) * 0.35 + i * 0.03 }}>
                    <ChampIcon id={c} size={30} state={g.game < l.games.length ? "burned" : "plain"} />
                  </motion.div>
                ))}
                <span className="lv-win mono">{short(blueWon ? g.blue : g.red)}</span>
              </div>
            );
          })}
          {!l && !ledger.error && <div className="skeleton" style={{ height: 210 }} />}
          {ledger.error && <p className="dim">Pro data unavailable: {ledger.error}</p>}
          {l && (
            <p className="dim" style={{ fontSize: 12, margin: "12px 0 0" }}>
              {l.teams.join(" vs ")}, {l.date.slice(0, 10)}. {l.distinctChampions} different champions across five games: under Fearless nothing repeats, so by game five
              40 champions are already gone.
              {l.erosion && (() => {
                const g5 = l.erosion.byGame.find((x) => x.game === 5);
                return g5 ? ` Across ${l.erosion.series.toLocaleString()} pro series, ${Math.round(g5.meanBurnedComfort * 100)}% of a team's top-5 comfort champions are burned by game five.` : "";
              })()}{" "}
              {l.attribution}
            </p>
          )}
        </motion.div>
      </section>

      <section className="pillars">
        {[
          {
            n: "01",
            t: "Objective setups",
            d: "For every dragon, grub, herald, baron and elder: who was committed at spawn, which role was absent, and expected objective control (xObj) before and after the setup. Replay any instance on the map.",
          },
          {
            n: "02",
            t: "Fearless series planner",
            d: "Live draft board and Monte Carlo series plan on real rosters and pools from public pro games: what each pick wins now, what it denies, and what it costs your later games.",
          },
          {
            n: "03",
            t: "Grounded brief",
            d: "One pre-game brief built only from the computed analysis: the opponent's setup tendencies, their draft dependencies and your exhaustion risks, each with its sample size.",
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
