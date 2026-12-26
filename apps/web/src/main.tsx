import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes, useLocation, Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "./styles.css";
import { AppProvider, useApp } from "./lib/store";
import { Logo, Toasts } from "./components/ui";
import Landing from "./pages/Landing";
import SeriesList from "./pages/SeriesList";
import SeriesWorkspace from "./pages/SeriesWorkspace";
import Teams from "./pages/Teams";
import TeamEditor from "./pages/TeamEditor";
import Setups from "./pages/Setups";

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error)
      return (
        <div className="empty">
          <h3>Something went wrong on this screen</h3>
          <p className="mono" style={{ fontSize: 12 }}>{this.state.error.message}</p>
          <button className="btn" onClick={() => { this.setState({ error: null }); location.assign("/"); }}>Back to home</button>
        </div>
      );
    return this.props.children;
  }
}

function StatusPills() {
  const { health, healthError } = useApp();
  if (healthError) return <span className="pill warn"><span className="dot" />Server unreachable</span>;
  if (!health) return null;
  return (
    <div className="status-row">
      <span className={`pill ${health.ddragon.source === "live" ? "ok" : "warn"}`} title="Champion data from Riot's public Data Dragon">
        <span className="dot" />
        Data Dragon {health.ddragon.version}
        {health.ddragon.source === "cache" ? " (cached)" : ""}
      </span>
      <span className={`pill ${health.pro.available ? "ok" : "off"}`} title="Public pro match data from Leaguepedia (CC BY-SA 3.0)">
        <span className="dot" />
        {health.pro.available ? `Pro data · ${health.pro.games?.toLocaleString()} games` : "Pro data missing"}
      </span>
      <span className={`pill ${health.setups.available ? "ok" : "off"}`} title="Objective setups from the official GRID hackathon data, kept on this machine">
        <span className="dot" />
        {health.setups.available ? `GRID setups · ${health.setups.games?.toLocaleString()} games` : "GRID setups not built"}
      </span>
      <span className={`pill ${health.ai.available ? "ok" : "off"}`} title={health.ai.reason}>
        <span className="dot" />
        AI briefs {health.ai.available ? "on" : "template only"}
      </span>
    </div>
  );
}

function Shell() {
  const location = useLocation();
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand" aria-label="Burnline home">
          <Logo />
          BURNLINE
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/series">Series</NavLink>
          <NavLink to="/setups">Setups</NavLink>
          <NavLink to="/teams">Teams</NavLink>
        </nav>
        <div className="spacer" />
        <StatusPills />
      </header>
      <main className="page">
        <AnimatePresence mode="wait">
          <motion.div key={location.pathname.split("/").slice(0, 3).join("/")} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
            <ErrorBoundary key={location.pathname}>
            <Routes location={location}>
              <Route path="/" element={<Landing />} />
              <Route path="/series" element={<SeriesList />} />
              <Route path="/series/:id" element={<SeriesWorkspace />} />
              <Route path="/setups" element={<Setups />} />
              <Route path="/teams" element={<Teams />} />
              <Route path="/teams/new" element={<TeamEditor />} />
              <Route path="/teams/:id" element={<TeamEditor />} />
              <Route
                path="*"
                element={
                  <div className="empty">
                    <h3>Page not found</h3>
                    <Link className="btn" to="/">Back home</Link>
                  </div>
                }
              />
            </Routes>
            </ErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>
      <footer className="footer">
        Burnline was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project. Built for the Cloud9 × JetBrains Sky's The Limit hackathon; not an official Cloud9 product.
      </footer>
      <Toasts />
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppProvider>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </AppProvider>
  </React.StrictMode>,
);
