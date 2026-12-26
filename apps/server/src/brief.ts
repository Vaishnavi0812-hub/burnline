import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import type { Champion, EngineWeights, Recommendation, Series, SimulationResult, Team, TeamScout } from "@burnline/engine";
import { buildContext, createNextGame, isDraftComplete, opponentOf, recommend, scoutTeam, seriesScore } from "@burnline/engine";

export const BriefSchema = z.object({
  headline: z.string().describe("One-sentence takeaway for the head coach, max ~18 words."),
  situation: z.string().describe("2-3 sentences on where the series stands in Fearless terms."),
  priorities: z
    .array(z.object({ title: z.string(), detail: z.string() }))
    .describe("3-5 concrete draft priorities for the next game, most important first."),
  threats: z.array(z.string()).describe("2-4 opponent threats grounded in the packet."),
  banPlan: z.array(z.object({ champion: z.string(), reason: z.string() })).describe("Up to 5 ban suggestions, champion display names."),
  caution: z.string().describe("One sentence on the model's limits or data provenance the staff should keep in mind."),
});
export type BriefContent = z.infer<typeof BriefSchema>;

export interface Brief {
  generator: "claude" | "template";
  model?: string;
  createdAt: string;
  gameNumber: number;
  content: BriefContent;
  note?: string;
}

/** Compact, fully-derived analysis packet. The LLM sees only this: no free recall of stats. */
export interface MacroInput {
  teamId: string;
  teamName: string;
  setup: { name: string; games: number; findings: Array<{ text: string; z: number; n: number }> } | null;
}

export function buildPacket(series: Series, teams: Team[], champions: Champion[], weights: EngineWeights, sim?: SimulationResult, macro?: MacroInput[]) {
  const name = new Map(champions.map((c) => [c.id, c.name]));
  const n = (id: string) => name.get(id) ?? id;
  const us = teams.find((t) => t.id === series.teamAId)!;
  const them = teams.find((t) => t.id === opponentOf(series, us.id))!;
  const last = series.games[series.games.length - 1];
  const game = last && !last.winnerTeamId && !isDraftComplete(last) ? last : createNextGame(series);
  const working: Series = game === last ? series : { ...series, games: [...series.games, game] };
  const ctx = buildContext(working, game, teams, weights);
  const recsFor = (teamId: string): Recommendation[] => [...recommend(ctx, 5, teamId, "ban"), ...recommend(ctx, 5, teamId, "pick")];
  const scoutUs: TeamScout = scoutTeam(working, us, game.number, weights.winProbability);
  const scoutThem: TeamScout = scoutTeam(working, them, game.number, weights.winProbability);
  const score = seriesScore(series);
  const pl = (s: TeamScout) =>
    s.players.map((p) => ({
      handle: p.handle,
      role: p.role,
      comfortLeft: p.comfortLeft,
      comfortTotal: p.comfortTotal,
      runway: p.runway,
      concentration: +p.concentration.toFixed(2),
      topAvailable: p.available.slice(0, 4).map((c) => `${n(c.championId)} (${c.value.toFixed(2)})`),
      burned: p.burned.map((c) => n(c.championId)),
    }));
  return {
    series: { name: series.name, bestOf: series.bestOf, fearless: series.fearless, score: `${us.name} ${score[us.id] ?? 0} - ${score[them.id] ?? 0} ${them.name}`, nextGame: game.number },
    dataProvenance: { [us.name]: scoutUs.dataSources, [them.name]: scoutThem.dataSources },
    ourTeam: { name: us.name, players: pl(scoutUs) },
    opponent: {
      name: them.name,
      players: pl(scoutThem),
      denialTargets: scoutThem.denialTargets.map((d) => ({ champion: n(d.championId), player: d.playerHandle, futureLoss: +d.loss.toFixed(2) })),
      flexPicks: scoutThem.flexPicks.map((f) => ({ champion: n(f.championId), players: f.players })),
    },
    ourExposure: scoutUs.denialTargets.slice(0, 5).map((d) => ({ champion: n(d.championId), player: d.playerHandle, futureLoss: +d.loss.toFixed(2) })),
    engineTopActionsForUs: recsFor(us.id).map((r) => ({ type: r.type, champion: n(r.championId), score: +r.score.toFixed(2), reasons: r.reasons })),
    objectiveSetups: macro
      ? Object.fromEntries(
          macro.map((m) => [
            m.teamId === us.id ? "ourTeam" : "opponent",
            m.setup ? { gridTeam: m.setup.name, games: m.setup.games, findings: m.setup.findings.map((f) => `${f.text} (n=${f.n}, z=${f.z.toFixed(1)})`) } : null,
          ]),
        )
      : null,
    simulation: sim
      ? {
          iterations: sim.iterations,
          ourSeriesWinRate: +sim.teamAWinRate.toFixed(2),
          stealRisks: sim.risks.slice(0, 5).map((r) => ({ champion: n(r.championId), player: r.playerHandle, stolen: +r.stolen.toFixed(2), used: +r.used.toFixed(2) })),
        }
      : null,
  };
}
export type Packet = ReturnType<typeof buildPacket>;

const SYSTEM = `You are a League of Legends esports draft analyst writing for a professional coaching staff preparing a Fearless Draft series.
You receive an analysis packet computed by Burnline's draft engine. Rules:
- Use ONLY facts in the packet. Do not add patch meta, matchup knowledge, player reputations or statistics that are not in the packet.
- Proficiency values run 0-1 (S=1.0, A=0.8, B=0.6, C=0.4). "runway" = comfort champions left minus games left in the worst case; negative means the player can run out of comfort picks. "concentration" near 1 means the player's comfort value sits in very few champions (vulnerable to denial). "futureLoss" is how much expected comfort a team loses for the rest of the series if that champion is burned.
- Under hard Fearless a pick burns the champion for BOTH teams for the rest of the series; bans do not burn.
- Be concrete and terse: name champions and players. Coaches skim.
- If dataProvenance shows "demo" sources, the caution must say the rosters are fictional demo data.
- objectiveSetups (when present) are neutral-objective tendencies measured from official GRID position data, each already tested against the league average. Use the opponent's to give one in-game plan priority or threat (for example where to contest or bait dragons), citing the finding. Do not invent macro facts beyond them.`;

let aiUnavailableReason: string | null = "Not checked yet";

/** Verify credentials once at startup with a token-free call (Models API), so the UI reports the truth. */
export async function probeAi(enabled: boolean) {
  if (!enabled) {
    aiUnavailableReason = "Disabled by BURNLINE_AI=off";
    return false;
  }
  try {
    const client = new Anthropic({ maxRetries: 0, timeout: 8000 });
    await client.models.list({ limit: 1 });
    aiUnavailableReason = null;
    return true;
  } catch (err) {
    aiUnavailableReason = err instanceof Anthropic.AuthenticationError
      ? "Anthropic credentials were rejected"
      : `No usable Anthropic credentials (run \`ant auth login\` or set ANTHROPIC_API_KEY): ${(err as Error).message.slice(0, 120)}`;
    return false;
  }
}

export function aiStatus(enabled: boolean) {
  if (!enabled) return { available: false, reason: "Disabled by BURNLINE_AI=off" };
  if (aiUnavailableReason) return { available: false, reason: aiUnavailableReason };
  return { available: true, reason: "Anthropic credentials verified" };
}

export async function generateBrief(packet: Packet, opts: { enabled: boolean; model: string }): Promise<Brief> {
  const base = { createdAt: new Date().toISOString(), gameNumber: packet.series.nextGame };
  if (opts.enabled && !aiUnavailableReason) {
    // credentials verified by probeAi at startup
    try {
      const client = new Anthropic();
      const response = await client.beta.messages.parse({
        model: opts.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium", format: betaZodOutputFormat(BriefSchema) },
        system: SYSTEM,
        messages: [{ role: "user", content: `Analysis packet (JSON):\n${JSON.stringify(packet)}\n\nWrite the pre-game brief for game ${packet.series.nextGame}.` }],
      });
      if (response.stop_reason === "end_turn" && response.parsed_output) {
        return { ...base, generator: "claude", model: response.model, content: response.parsed_output };
      }
      return { ...base, generator: "template", content: templateBrief(packet), note: `Claude returned no usable brief (stop_reason: ${response.stop_reason}); showing the deterministic brief.` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof Anthropic.AuthenticationError || /api[_ ]?key|credential|auth/i.test(msg)) {
        aiUnavailableReason = "No valid Anthropic credentials (run `ant auth login` or set ANTHROPIC_API_KEY)";
      }
      return { ...base, generator: "template", content: templateBrief(packet), note: `AI brief unavailable: ${aiUnavailableReason ?? msg}. Showing the deterministic brief.` };
    }
  }
  return { ...base, generator: "template", content: templateBrief(packet), note: aiUnavailableReason ?? (opts.enabled ? undefined : "AI disabled") };
}

/** Deterministic brief built from the same packet, so the feature never depends on an LLM being reachable. */
export function templateBrief(p: Packet): BriefContent {
  const shortOpp = p.opponent.players.filter((x) => x.runway < 0).sort((a, b) => a.runway - b.runway);
  const shortUs = p.ourTeam.players.filter((x) => x.runway < 0).sort((a, b) => a.runway - b.runway);
  const concentrated = [...p.opponent.players].sort((a, b) => b.concentration - a.concentration)[0];
  const bans = p.engineTopActionsForUs.filter((a) => a.type === "ban");
  const picks = p.engineTopActionsForUs.filter((a) => a.type === "pick");
  const priorities: BriefContent["priorities"] = [];
  if (p.opponent.denialTargets[0]) {
    const d = p.opponent.denialTargets[0];
    priorities.push({ title: `Deny ${d.champion}`, detail: `It carries the most future comfort for ${d.player} (−${d.futureLoss} if burned). Picking it under hard Fearless removes it for the rest of the series.` });
  }
  if (shortUs[0]) priorities.push({ title: `Protect ${shortUs[0].handle}'s pool`, detail: `${shortUs[0].handle} (${shortUs[0].role}) has ${shortUs[0].comfortLeft} comfort picks left: runway ${shortUs[0].runway}. Avoid burning them on low-value games and flex others into the role.` });
  if (picks[0]) priorities.push({ title: `Value pick: ${picks[0].champion}`, detail: picks[0].reasons.join("; ") });
  if (concentrated) priorities.push({ title: `Pressure ${concentrated.handle}`, detail: `${Math.round(concentrated.concentration * 100)}% of their comfort value sits in their top three: ${concentrated.topAvailable.slice(0, 3).join(", ")}.` });
  const oppMacro = (p.objectiveSetups as { opponent?: { findings: string[] } | null } | null)?.opponent;
  if (oppMacro?.findings[0]) priorities.push({ title: "Objective setups", detail: `From GRID positions: ${oppMacro.findings[0]}` });
  const threats = [
    ...(oppMacro?.findings.slice(1, 3) ?? []),
    ...p.opponent.flexPicks.slice(0, 2).map((f) => `${f.champion} flexes across ${f.players.join(" and ")}`),
    ...p.ourExposure.slice(0, 2).map((e) => `Opponent can burn ${e.champion} from ${e.player} (−${e.futureLoss} future comfort)`),
  ];
  const demo = Object.values(p.dataProvenance).some((s) => "demo" in (s as Record<string, number>));
  return {
    headline: shortOpp[0]
      ? `${shortOpp[0].handle} is running out of comfort picks; make them play off-pool.`
      : `Game ${p.series.nextGame}: spend cheap picks, deny ${p.opponent.denialTargets[0]?.champion ?? "their best champions"}.`,
    situation: `${p.series.score} in a Bo${p.series.bestOf} with ${p.series.fearless} Fearless. Opponent comfort picks remaining: ${p.opponent.players.map((x) => `${x.handle} ${x.comfortLeft}`).join(", ")}.`,
    priorities: priorities.slice(0, 5),
    threats: threats.length ? threats : ["No flex or exposure threats detected in current pools."],
    banPlan: bans.slice(0, 5).map((b) => ({ champion: b.champion, reason: b.reasons[0] ?? "" })),
    caution: demo
      ? "Rosters include fictional demo data; numbers illustrate the model, not real players."
      : "Values come from coach-entered tiers and imported records; they model comfort, not matchups or patch strength.",
  };
}
