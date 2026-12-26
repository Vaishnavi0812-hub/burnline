import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ROLES, type PoolEntry, type Role, type Team, type Tier } from "@burnline/engine";
import { api, type GridImport, type TeamInput } from "../lib/api";
import { useApp } from "../lib/store";
import { ChampIcon, ChampionPicker, ErrorBox, Modal, Skeleton, Spinner, TierBadge } from "../components/ui";

const NEXT_TIER: Record<Tier, Tier> = { S: "A", A: "B", B: "C", C: "S" };

function blank(): TeamInput {
  return { name: "", tag: "", source: "manual", players: ROLES.map((role) => ({ handle: "", role, pool: [] })) };
}

export default function TeamEditor() {
  const { id } = useParams();
  const isNew = !id;
  const nav = useNavigate();
  const { toast, health, championById } = useApp();
  const [team, setTeam] = useState<TeamInput | null>(isNew ? blank() : null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);

  useEffect(() => {
    if (isNew) {
      setTeam(blank());
      return;
    }
    api.team(id!).then(
      (t) => setTeam({ name: t.name, tag: t.tag, source: t.source, notes: t.notes, players: t.players }),
      (e) => setLoadError(e.message),
    );
  }, [id, isNew]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  if (loadError) return <ErrorBox message={loadError} />;
  if (!team) return <Skeleton h={500} />;

  const update = (fn: (t: TeamInput) => TeamInput) => {
    setTeam((t) => (t ? fn(t) : t));
    setDirty(true);
  };
  const setPlayer = (role: Role, fn: (p: TeamInput["players"][number]) => TeamInput["players"][number]) =>
    update((t) => ({ ...t, players: t.players.map((p) => (p.role === role ? fn(p) : p)) }));

  const valid = team.name.trim() && team.tag.trim() && team.players.every((p) => p.handle.trim());

  const save = async () => {
    if (!valid) {
      toast("error", "Team name, tag and all five player handles are required");
      return;
    }
    setSaving(true);
    try {
      const body: TeamInput = team;
      const saved: Team = isNew ? await api.createTeam(body) : await api.updateTeam(id!, body);
      setDirty(false);
      toast("ok", "Team saved");
      if (isNew) nav(`/teams/${saved.id}`, { replace: true });
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!confirm(`Delete ${team.name}?`)) return;
    try {
      await api.deleteTeam(id!);
      toast("ok", "Team deleted");
      nav("/teams");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  return (
    <div>
      <div className="row between wrap" style={{ marginBottom: 20 }}>
        <div>
          <div className="eyebrow">{isNew ? "New team" : "Edit team"}</div>
          <h1 className="display" style={{ margin: "4px 0 0", fontSize: 30 }}>{team.name || "Untitled team"}</h1>
        </div>
        <div className="row wrap">
          {!isNew && <button className="btn ghost danger" onClick={remove}>Delete</button>}
          <button className="btn" onClick={() => setCsvOpen(true)} disabled={isNew} title={isNew ? "Save the team first" : undefined}>Import CSV</button>
          <button className="btn" onClick={() => setGridOpen(true)} title={health?.grid.configured ? "Import from official GRID esports data" : "GRID_API_KEY not configured on the server"}>
            Import from GRID
          </button>
          <button className="btn primary" onClick={save} disabled={saving || !dirty}>{saving && <Spinner />} {dirty ? "Save changes" : "Saved"}</button>
        </div>
      </div>

      {team.source === "demo" && <div className="note-box ember" style={{ marginBottom: 16 }}>This is a fictional demo roster. Edit freely or create your own team.</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row wrap">
          <label className="label" style={{ flex: "2 1 220px" }}>
            Team name
            <input className="input" value={team.name} onChange={(e) => update((t) => ({ ...t, name: e.target.value }))} maxLength={60} />
          </label>
          <label className="label" style={{ flex: "0 1 120px" }}>
            Tag
            <input className="input" value={team.tag} onChange={(e) => update((t) => ({ ...t, tag: e.target.value.toUpperCase() }))} maxLength={6} />
          </label>
          <label className="label" style={{ flex: "3 1 300px" }}>
            Notes
            <input className="input" value={team.notes ?? ""} onChange={(e) => update((t) => ({ ...t, notes: e.target.value }))} maxLength={500} />
          </label>
        </div>
      </div>

      <div className="legend" style={{ marginBottom: 10 }}>
        <span><TierBadge tier="S" /> 1.0</span>
        <span><TierBadge tier="A" /> 0.8</span>
        <span><TierBadge tier="B" /> 0.6 · comfort threshold</span>
        <span><TierBadge tier="C" /> 0.4</span>
        <span className="dim">Click a tier to cycle it. Observed records (games / wins) nudge proficiency with a shrunk win rate.</span>
      </div>

      <div className="roster-grid">
        {team.players.map((p) => (
          <div key={p.role} className="roster-row">
            <span className="role-tag">{p.role}</span>
            <input className="input" placeholder="Player handle" value={p.handle} onChange={(e) => setPlayer(p.role, (x) => ({ ...x, handle: e.target.value }))} maxLength={32} aria-label={`${p.role} handle`} />
            <div className="pool-editor">
              {[...p.pool].sort((a, b) => "SABC".indexOf(a.tier) - "SABC".indexOf(b.tier)).map((e) => (
                <span key={e.championId} className="pool-chip" title={`${championById.get(e.championId)?.name ?? e.championId}${e.games ? ` · ${e.wins ?? 0}W ${e.games - (e.wins ?? 0)}L` : ""} · source: ${e.source}`}>
                  <ChampIcon id={e.championId} size={24} />
                  <span style={{ maxWidth: 80, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{championById.get(e.championId)?.name ?? e.championId}</span>
                  {e.games ? <span className="mono dim" style={{ fontSize: 10 }}>{e.wins ?? 0}-{e.games - (e.wins ?? 0)}</span> : null}
                  <TierBadge tier={e.tier} onClick={() => setPlayer(p.role, (x) => ({ ...x, pool: x.pool.map((y) => (y.championId === e.championId ? { ...y, tier: NEXT_TIER[y.tier] } : y)) }))} />
                  <button className="x" aria-label="Remove" onClick={() => setPlayer(p.role, (x) => ({ ...x, pool: x.pool.filter((y) => y.championId !== e.championId) }))}>×</button>
                </span>
              ))}
              <ChampionPicker
                exclude={new Set(p.pool.map((e) => e.championId))}
                onPick={(c) => setPlayer(p.role, (x) => ({ ...x, pool: [...x.pool, { championId: c.id, tier: "B", source: "manual" } as PoolEntry] }))}
              />
            </div>
          </div>
        ))}
      </div>

      {!isNew && (
        <CsvModal
          open={csvOpen}
          onClose={() => setCsvOpen(false)}
          teamId={id!}
          dirty={dirty}
          onImported={(t) => {
            setTeam({ name: t.name, tag: t.tag, source: t.source, notes: t.notes, players: t.players });
            setDirty(false);
          }}
        />
      )}
      <GridModal
        open={gridOpen}
        onClose={() => setGridOpen(false)}
        configured={!!health?.grid.configured}
        onApply={(mapping, imp) => {
          update((t) => ({
            ...t,
            name: t.name || imp.teamName,
            source: "grid",
            players: t.players.map((p) => {
              const src = imp.players.find((x) => x.gridPlayerId === mapping[p.role]);
              if (!src) return p;
              return { ...p, handle: src.handle, pool: src.champions.map((c) => ({ championId: c.championId, tier: c.suggestedTier, games: c.games, wins: c.wins, source: "grid" as const })) };
            }),
          }));
          toast("ok", "GRID data applied. Review the tiers, then save.");
          setGridOpen(false);
        }}
      />
    </div>
  );
}

function CsvModal({ open, onClose, teamId, dirty, onImported }: { open: boolean; onClose: () => void; teamId: string; dirty: boolean; onImported: (t: Team) => void }) {
  const { toast } = useApp();
  const [csv, setCsv] = useState("role,handle,champion,tier,games,wins\nMID,Vesper,Azir,S,12,8\nMID,Vesper,Orianna,A\n");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const run = async () => {
    setBusy(true);
    setErrors([]);
    try {
      const r = await api.importCsv(teamId, csv, mode);
      onImported(r.team);
      setErrors(r.errors);
      toast("ok", `Imported ${r.imported} pool entries`);
      if (!r.errors.length) onClose();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose}>
      <h2>Import pools from CSV</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        One row per champion: <span className="mono">role, handle, champion, tier[, games, wins]</span>. Champion names like "Kai'Sa" or "Wukong" are resolved automatically.
      </p>
      {dirty && <div className="note-box ember" style={{ marginBottom: 10 }}>You have unsaved edits; importing reloads the team from the server and discards them.</div>}
      <textarea className="textarea" rows={9} style={{ width: "100%" }} value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="CSV" />
      <div className="row between" style={{ marginTop: 12 }}>
        <div className="seg">
          <button className={mode === "merge" ? "on" : ""} onClick={() => setMode("merge")}>Merge</button>
          <button className={mode === "replace" ? "on" : ""} onClick={() => setMode("replace")}>Replace roles in file</button>
        </div>
        <button className="btn primary" onClick={run} disabled={busy}>{busy && <Spinner />} Import</button>
      </div>
      {errors.length > 0 && (
        <div className="error-box" style={{ marginTop: 12 }}>
          {errors.slice(0, 8).map((e) => <div key={e}>{e}</div>)}
        </div>
      )}
    </Modal>
  );
}

function GridModal({ open, onClose, configured, onApply }: { open: boolean; onClose: () => void; configured: boolean; onApply: (mapping: Record<Role, string>, imp: GridImport) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Array<{ id: string; name: string }> | null>(null);
  const [imp, setImp] = useState<GridImport | null>(null);
  const [mapping, setMapping] = useState<Record<Role, string>>({ TOP: "", JUNGLE: "", MID: "", BOT: "", SUPPORT: "" });
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    setBusy(true);
    setError(null);
    try {
      setResults(await api.gridTeams(q));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const load = async (gridTeamId: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.gridImport(gridTeamId, count);
      setImp(r);
      const m = { TOP: "", JUNGLE: "", MID: "", BOT: "", SUPPORT: "" } as Record<Role, string>;
      ROLES.forEach((role, i) => (m[role] = r.players[i]?.gridPlayerId ?? ""));
      setMapping(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose}>
      <h2>Import from GRID</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Pulls a team's recent official LoL series from GRID and builds per-player champion records. Tiers are suggested from games played and win rate; review them before saving.
      </p>
      {!configured && (
        <div className="note-box ember">
          GRID is not configured. Set <span className="mono">GRID_API_KEY</span> in the server's <span className="mono">.env</span> (hackathon entrants can request access) and restart the server.
        </div>
      )}
      {configured && (
        <div className="stack">
          <div className="note-box" style={{ fontSize: 12 }}>The GRID adapter has not yet been verified against the live API. Any schema error from GRID is shown here verbatim.</div>
          {!imp && (
            <>
              <div className="row">
                <input className="input" style={{ flex: 1 }} placeholder="Team name, e.g. Cloud9" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && q.trim().length >= 2 && search()} />
                <select className="select" value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Series to scan">
                  {[5, 10, 20].map((n) => <option key={n} value={n}>last {n} series</option>)}
                </select>
                <button className="btn primary" onClick={search} disabled={busy || q.trim().length < 2}>{busy && <Spinner />} Search</button>
              </div>
              {results?.length === 0 && <p className="dim">No GRID teams match.</p>}
              {results?.map((t) => (
                <button key={t.id} className="btn" style={{ justifyContent: "space-between" }} onClick={() => load(t.id)} disabled={busy}>
                  {t.name} <span className="mono dim">{t.id}</span>
                </button>
              ))}
            </>
          )}
          {imp && (
            <>
              <div className="muted">
                <strong style={{ color: "var(--text)" }}>{imp.teamName || "Team"}</strong>: {imp.gamesCounted} games from {imp.seriesScanned}/{imp.seriesRequested} series.
                {imp.unresolvedChampions.length > 0 && <> Unrecognised champions skipped: {imp.unresolvedChampions.join(", ")}.</>}
              </div>
              {ROLES.map((role) => (
                <div key={role} className="row">
                  <span className="role-tag" style={{ width: 80, paddingTop: 0 }}>{role}</span>
                  <select className="select" style={{ flex: 1 }} value={mapping[role]} onChange={(e) => setMapping({ ...mapping, [role]: e.target.value })}>
                    <option value="">— keep current —</option>
                    {imp.players.map((p) => <option key={p.gridPlayerId} value={p.gridPlayerId}>{p.handle} · {p.games} games · {p.champions.length} champions</option>)}
                  </select>
                </div>
              ))}
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn ghost" onClick={() => setImp(null)}>Back</button>
                <button className="btn primary" onClick={() => onApply(mapping, imp)}>Apply to roster</button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <div className="error-box" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}
