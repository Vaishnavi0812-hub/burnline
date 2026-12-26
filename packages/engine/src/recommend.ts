import type { DraftContext, PlayerState } from "./value.js";
import { bestNow, futureLoss, marginalNow, actingTeamId } from "./value.js";
import { nextStep, opponentOf } from "./draft.js";
import type { Role } from "./types.js";

export interface Recommendation {
  championId: string;
  type: "ban" | "pick";
  score: number;
  /** Role the champion would be assigned to (picks only). */
  role?: Role;
  playerHandle?: string;
  components: {
    /** Comfort our player gets on it this game (picks) */
    now: number;
    /** What the opponent loses this game if they cannot have it */
    denyNow: number;
    /** What the opponent loses in later games (hard Fearless: our pick burns it for them too) */
    denyFuture: number;
    /** What WE lose in later games by burning it now */
    futureCost: number;
    /** Bans only: what we give up this game by banning it ourselves */
    selfCost: number;
  };
  reasons: string[];
}

const fmt = (v: number) => v.toFixed(2);

function describeTier(v: number) {
  if (v >= 0.9) return "S-tier";
  if (v >= 0.72) return "A-tier";
  if (v >= 0.54) return "B-tier";
  return "C-tier";
}

/**
 * Score every relevant champion for the team acting at the current draft step.
 * Candidate set: every available champion that appears in either team's pool.
 */
export function recommend(ctx: DraftContext, limit = 12, forTeamId?: string, typeOverride?: "ban" | "pick"): Recommendation[] {
  const next = nextStep(ctx.game);
  if (!next) return [];
  const step = { ...next, type: typeOverride ?? next.type };
  const usId = forTeamId ?? actingTeamId(ctx)!;
  const themId = opponentOf(ctx.series, usId);
  const us = ctx.teams[usId]!;
  const them = ctx.teams[themId]!;
  const w = ctx.futureWeights;
  const W = ctx.weights;
  const hard = ctx.series.fearless === "hard";

  const candidates = new Set<string>();
  for (const ts of [us, them]) for (const p of ts.players) for (const c of p.now.keys()) candidates.add(c);

  const out: Recommendation[] = [];
  for (const c of candidates) {
    if (ctx.used.has(c)) continue;
    const themHasNow = [...(them.index.get(c) ?? [])].some((p) => p.now.has(c));
    const usHasNow = [...(us.index.get(c) ?? [])].some((p) => p.now.has(c));
    const reasons: string[] = [];

    if (step.type === "pick") {
      if (!usHasNow) continue; // we only recommend picks our players can actually play
      const best = bestNow(us, c)!;
      if (!best) continue;
      const deny = themHasNow ? marginalNow(them, c) : { value: 0 as number, player: undefined as PlayerState | undefined };
      const dFuture = hard ? futureLoss(them, c, w) : { value: 0, worst: undefined as PlayerState | undefined };
      const fCost = futureLoss(us, c, w);
      const comp = {
        now: best.value,
        denyNow: deny.value,
        denyFuture: dFuture.value,
        futureCost: fCost.value,
        selfCost: 0,
      };
      const score = comp.now + W.denyNow * comp.denyNow + W.denyFuture * comp.denyFuture - W.futureCost * comp.futureCost;
      reasons.push(`${describeTier(best.value)} for ${best.player.handle} (${best.player.role})`);
      if (deny.value > 0.05 && deny.player) reasons.push(`Takes a ${describeTier(deny.player.now.get(c)!)} option from ${deny.player.handle} (${deny.player.role})`);
      if (dFuture.value > 0.05 && dFuture.worst) reasons.push(`Burns it for ${dFuture.worst.handle} for the rest of the series (−${fmt(dFuture.value)})`);
      if (fCost.value > 0.08) reasons.push(`Costs ${fCost.worst ? `${fCost.worst.handle} ` : ""}${fmt(fCost.value)} of future comfort`);
      else if (w.length > 0) reasons.push("Cheap to burn: deep pool behind it");
      out.push({ championId: c, type: "pick", score, role: best.player.role, playerHandle: best.player.handle, components: comp, reasons });
    } else {
      if (!themHasNow) continue;
      const deny = marginalNow(them, c);
      const raw = bestNow(them, c);
      if (!raw) continue;
      const flexCount = (them.index.get(c) ?? []).filter((p) => p.open && (p.now.get(c) ?? 0) >= 0.6).length;
      const ours = usHasNow ? marginalNow(us, c).value : 0;
      const flexBonus = Math.max(0, flexCount - 1) * 0.1;
      // Marginal drop dominates; raw strength breaks ties when the opponent has equal fallbacks.
      const comp = { now: 0, denyNow: deny.value + flexBonus + 0.15 * raw.value, denyFuture: 0, futureCost: 0, selfCost: ours * 0.5 };
      const score = comp.denyNow - comp.selfCost;
      if (deny.player && deny.value > 0.01)
        reasons.push(`Removes ${deny.player.handle}'s ${describeTier(deny.player.now.get(c)!)} option (drop ${fmt(deny.value)})`);
      else reasons.push(`${describeTier(raw.value)} for ${raw.player.handle}, though they have an equal fallback`);
      if (flexCount > 1) reasons.push(`Flex threat: ${flexCount} of their open roles play it`);
      if (ours > 0.05) reasons.push(`Self-cost: gives up ${fmt(ours)} of own comfort this game`);
      if (hard) reasons.push("Bans do not burn: it returns next game");
      out.push({ championId: c, type: "ban", score, components: comp, reasons });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}
