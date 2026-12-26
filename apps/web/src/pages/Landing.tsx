import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { api } from "../lib/api";
import { iconUrl, useApp, useLoad } from "../lib/store";
import { ChampIcon } from "../components/ui";
import { HeroScene, Scene, Tilt, webglAvailable } from "../components/cinema";

/** "Karmine Corp" → "KC", "Cloud9" → "Cloud9". */
const short = (name: string) => (name.includes(" ") ? name.split(" ").map((w) => w[0]).join("").slice(0, 3).toUpperCase() : name.slice(0, 6));

type Ledger = Awaited<ReturnType<typeof api.proLedger>>;

/** Words rise out of a mask, one after another, like a title card. */
function TitleCard({ lines, reduced }: { lines: { text: string; className?: string }[]; reduced: boolean }) {
  let k = 0;
  return (
    <h1>
      {lines.map((ln, li) => (
        <span key={li} className={`title-line ${ln.className ?? ""}`}>
          {ln.text.split(" ").map((w, wi) => {
            const d = 0.35 + k++ * 0.09;
            return (
              <span key={wi} className="word-mask">
                <motion.span className="word" initial={reduced ? false : { y: "110%", rotateX: -70 }} animate={{ y: "0%", rotateX: 0 }} transition={{ delay: d, duration: 0.9, ease: [0.16, 1, 0.3, 1] }}>
                  {w}
                </motion.span>
              </span>
            );
          }).flatMap((el, wi) => (wi === 0 ? [el] : [" ", el]))}
        </span>
      ))}
    </h1>
  );
}

/** Cinema bars that open on arrival. Portalled to <body>: inside the page's transformed wrapper, position: fixed would follow the wrapper. */
function Letterbox() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), 2600);
    return () => clearTimeout(t);
  }, []);
  if (!on) return null;
  const ease = [0.7, 0, 0.2, 1] as const;
  return createPortal(
    <>
      <motion.div className="letterbox top" initial={{ y: 0 }} animate={{ y: "-100%" }} transition={{ delay: 1.1, duration: 1.2, ease }} />
      <motion.div className="letterbox bot" initial={{ y: 0 }} animate={{ y: "100%" }} transition={{ delay: 1.1, duration: 1.2, ease }} />
    </>,
    document.body,
  );
}

/** Flat ledger, used when WebGL is unavailable. */
function LedgerFlat({ l }: { l: Ledger }) {
  return (
    <div className="ledger-visual">
      {l.games.map((g) => (
        <div className="lv-row" key={g.game}>
          <span className="lv-label">GAME {g.game}</span>
          {g.picks.map((c, i) => (
            <div key={c} className={i === 5 ? "lv-split" : undefined}>
              <ChampIcon id={c} size={30} state={g.game < l.games.length ? "burned" : "plain"} />
            </div>
          ))}
          <span className="lv-win mono">{short(g.winner === "blue" ? g.blue : g.red)}</span>
        </div>
      ))}
    </div>
  );
}

export default function Landing() {
  const ledger = useLoad(() => api.proLedger("Cloud9"), []);
  const l = ledger.data;
  const { health, version, championById } = useApp();
  const reduced = !!useReducedMotion();
  const can3d = useMemo(() => webglAvailable(), []);
  const status = useLoad(() => (health?.setups.available ? api.setupStatus().catch(() => null) : Promise.resolve(null)), [health?.setups.available]);
  const evalx = status.data && status.data.available ? status.data.evaluation : null;
  const g5 = l?.erosion?.byGame.find((x) => x.game === 5);

  const heroGames = useMemo(
    () =>
      l?.games.map((g) => ({
        game: g.game,
        icons: g.picks.map((id) => {
          const c = championById.get(id);
          return c && version ? iconUrl(version, c.image) : null;
        }),
      })) ?? [],
    [l, championById, version],
  );

  const stats = [
    health?.setups.games ? { v: health.setups.games.toLocaleString(), l: "pro games of official GRID positional data, every objective spawn tracked" } : null,
    evalx ? { v: evalx.setup.auc.toFixed(3), u: "AUC", l: `predicting who takes the objective from positions, vs ${evalx.baseline.auc.toFixed(3)} from gold alone, on ${evalx.test.toLocaleString()} unseen 2026 spawns` } : null,
    health?.pro.games ? { v: health.pro.games.toLocaleString(), l: "public pro drafts behind the Fearless forecast and champion pools (Leaguepedia)" } : null,
    g5 && l?.erosion ? { v: `${Math.round(g5.meanBurnedComfort * 100)}`, u: "%", l: `of a team's top-5 comfort champions already burned by game five, across ${l.erosion.series.toLocaleString()} real series` } : null,
  ].filter(Boolean) as { v: string; u?: string; l: string }[];

  return (
    <div>
      {!reduced && <Letterbox />}
      <section className="hero-cine">
        {can3d && l && (
          <motion.div className="scene" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.6 }}>
            <Scene className="scene" fallback={null}>
              <HeroScene version={version} games={heroGames} reduced={reduced} />
            </Scene>
          </motion.div>
        )}
        <div className="scene-fade" />
        <div className="hero-copy">
          <motion.span className="pill sky" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2, duration: 0.8 }}>
            League of Legends · pro coaching staff
          </motion.span>
          <TitleCard reduced={reduced} lines={[{ text: "Scout the setup," }, { text: "not the scoreboard.", className: "grad" }]} />
          <motion.p className="lead" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.1, duration: 0.9 }}>
            Objective stats tell you who took the dragon. Burnline shows how many players each team had at the pit when it spawned, who was missing, and what that
            positioning was worth. Then it carries that scouting into a Fearless Draft planner that prices every pick against the games still to come.
          </motion.p>
          <motion.div className="row wrap" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.3, duration: 0.9 }}>
            <Link to="/setups" className="btn primary lg">
              Scout objective setups →
            </Link>
            <Link to="/series/c9-vs-tl" className="btn lg">
              Plan C9 vs TL Fearless Bo5
            </Link>
          </motion.div>
          {!can3d && l && (
            <div style={{ marginTop: 28 }}>
              <LedgerFlat l={l} />
            </div>
          )}
          {ledger.error && <p className="dim">Pro data unavailable: {ledger.error}</p>}
        </div>
        {l && can3d && (
          <motion.div className="scene-caption" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 3.4, duration: 1 }}>
            <div className="eyebrow">Burn ledger · {l.tournament}</div>
            <div className="t">
              {l.teams.join(" vs ")} · {l.games.length} games · {l.distinctChampions} champions
            </div>
            <div className="scene-legend">
              <span><i style={{ background: "var(--sky)" }} />live game</span>
              <span><i style={{ background: "var(--ember)" }} />burned under Fearless</span>
            </div>
            <div className="dim small" style={{ marginTop: 6 }}>Each row is one game of a real series; nothing picked in it can be picked again. {l.attribution}</div>
          </motion.div>
        )}
      </section>

      {stats.length > 0 && (
        <section className="stat-strip">
          {stats.map((s, i) => (
            <motion.div key={i} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.1, duration: 0.8, ease: [0.16, 1, 0.3, 1] }}>
              <div className="v">
                {s.v}
                {s.u && <small>{s.u}</small>}
              </div>
              <div className="l">{s.l}</div>
            </motion.div>
          ))}
        </section>
      )}

      <section className="pillars">
        {[
          {
            n: "01",
            t: "Objective setups",
            d: "For every dragon, grub, herald, baron and elder: who was committed at spawn, which role was absent, and expected objective control (xObj) before and after the setup. Replay any instance in 3D.",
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
          <motion.div key={p.n} initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.12, duration: 0.8, ease: [0.16, 1, 0.3, 1] }}>
            <Tilt className="card pillar">
              <span className="num">{p.n}</span>
              <h3>{p.t}</h3>
              <p>{p.d}</p>
            </Tilt>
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
