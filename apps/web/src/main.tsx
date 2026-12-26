import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes, useLocation, Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import "@fontsource-variable/manrope";
import "@fontsource-variable/big-shoulders-display";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "./styles.css";
import { AppProvider, useApp } from "./lib/store";
import { Logo, Modal, Spinner, Toasts } from "./components/ui";
import { api } from "./lib/api";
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
      {health.access.required && (
        <button
          className={`pill as-button ${health.access.authorized ? "ok" : "warn"}`}
          onClick={() => (health.access.authorized ? api.lock().then(() => location.reload()) : window.dispatchEvent(new Event("burnline:access-required")))}
          title={health.access.authorized ? "Signed in with the judge access token. Click to sign out." : "This deployment keeps GRID-derived data behind an access token."}
        >
          <span className="dot" />
          {health.access.authorized ? "Judge access" : "Enter access token"}
        </button>
      )}
      <span className={`pill ${health.ai.available ? "ok" : "off"}`} title={health.ai.reason}>
        <span className="dot" />
        AI briefs {health.ai.available ? "on" : "template only"}
      </span>
    </div>
  );
}

/** Token form for hosted deployments: the GRID hackathon data may be shown to judges but not published. */
function AccessGate() {
  const { health } = useApp();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("burnline:access-required", show);
    return () => window.removeEventListener("burnline:access-required", show);
  }, []);
  useEffect(() => {
    if (health?.access.required && health.access.scope === "all" && !health.access.authorized) setOpen(true);
  }, [health]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.unlock(token.trim());
      location.reload();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={() => setOpen(false)}>
      <h2>Judge access</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Objective setups are built from the official GRID hackathon data, which may be shown to judges but not published. Enter the access token from the submission's testing instructions.
      </p>
      <form onSubmit={submit} className="row" style={{ gap: 8 }}>
        <input className="input" type="password" autoFocus value={token} onChange={(e) => setToken(e.target.value)} placeholder="Access token" aria-label="Access token" style={{ flex: 1 }} />
        <button className="btn primary" disabled={busy || !token.trim()}>
          {busy && <Spinner />} Unlock
        </button>
      </form>
      {err && <p className="error-text small" style={{ marginBottom: 0 }}>{err}</p>}
    </Modal>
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
      <AccessGate />
      <main className="page">
        <AnimatePresence mode="wait">
          <motion.div
            className="stage"
            key={location.pathname.split("/").slice(0, 3).join("/")}
            initial={{ opacity: 0, rotateX: 7, scale: 0.965, y: 28, filter: "blur(10px)" }}
            animate={{ opacity: 1, rotateX: 0, scale: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none", transform: "none" } }}
            exit={{ opacity: 0, scale: 1.025, y: -12, filter: "blur(8px)" }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          >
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
