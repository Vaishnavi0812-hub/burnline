/**
 * Pull every top-tier ("Primary") professional LoL game since 2025-01-01 from Leaguepedia:
 *   - ScoreboardGames  : teams, winner, patch, picks, bans, match grouping
 *   - PicksAndBansS7   : the ordered draft (ban/pick sequence and role of each pick)
 *   (Team1Players/Team2Players and PicksByRoleOrder are role-ordered: Top, Jungle, Mid, Bot, Support)
 * Raw pages are cached in data/raw/leaguepedia (gitignored). Run `tsx tools/leaguepedia/compile.ts` afterwards.
 *
 * Usage: npx tsx tools/leaguepedia/fetch.ts [--from 2025-01-01]
 */
import path from "node:path";
import fs from "node:fs";
import { LeaguepediaClient } from "./client.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
const RAW = path.join(ROOT, "data/raw/leaguepedia");
const fromArg = process.argv.indexOf("--from");
const FROM = fromArg > 0 ? process.argv[fromArg + 1]! : "2025-01-01";

function quarters(from: string) {
  const out: Array<[string, string]> = [];
  let d = new Date(`${from}T00:00:00Z`);
  const end = new Date();
  while (d < end) {
    const n = new Date(d);
    n.setUTCMonth(n.getUTCMonth() + 3);
    out.push([d.toISOString().slice(0, 10), n.toISOString().slice(0, 10)]);
    d = n;
  }
  return out;
}

const TOP = 'T.TournamentLevel="Primary"';
const range = (a: string, b: string) => `SG.DateTime_UTC >= "${a}" AND SG.DateTime_UTC < "${b}"`;

async function main() {
  const client = new LeaguepediaClient(path.join(RAW, "pages"), Number(process.env.LEAGUEPEDIA_DELAY_MS ?? 3000));
  if (process.env.LEAGUEPEDIA_BOT_USER && process.env.LEAGUEPEDIA_BOT_PASSWORD) {
    await client.login(process.env.LEAGUEPEDIA_BOT_USER, process.env.LEAGUEPEDIA_BOT_PASSWORD);
    console.log("Logged in to Leaguepedia with a bot password.");
  } else console.log("Querying Leaguepedia logged-out (set LEAGUEPEDIA_BOT_USER/PASSWORD if rate limited).");

  const games: Array<Record<string, string>> = [];
  const drafts: Array<Record<string, string>> = [];
  const pbFields = [
    "PB.GameId,PB.Team1PicksByRoleOrder,PB.Team2PicksByRoleOrder",
    ...[1, 2].flatMap((t) => [1, 2, 3, 4, 5].flatMap((i) => [`PB.Team${t}Ban${i}`, `PB.Team${t}Pick${i}`, `PB.Team${t}Role${i}`])),
  ].join(",");

  for (const [a, b] of quarters(FROM)) {
    console.log(`Window ${a} → ${b}`);
    games.push(
      ...(await client.all(
        {
          tables: "ScoreboardGames=SG,Tournaments=T",
          join_on: "SG.OverviewPage=T.OverviewPage",
          fields:
            "SG.GameId,SG.MatchId,SG.DateTime_UTC=Date,SG.Patch,SG.N_GameInMatch=N,SG.Team1,SG.Team2,SG.WinTeam,SG.Team1Bans,SG.Team2Bans,SG.Team1Picks,SG.Team2Picks,SG.Team1Players,SG.Team2Players,SG.Tournament,T.League,T.Region",
          where: `${TOP} AND ${range(a, b)}`,
          order_by: "SG.DateTime_UTC",
        },
        "games",
      )),
    );
    drafts.push(
      ...(await client.all(
        {
          tables: "PicksAndBansS7=PB,ScoreboardGames=SG,Tournaments=T",
          join_on: "PB.GameId=SG.GameId,SG.OverviewPage=T.OverviewPage",
          fields: pbFields,
          where: `${TOP} AND ${range(a, b)}`,
          order_by: "SG.DateTime_UTC",
        },
        "drafts",
      )),
    );
  }
  fs.mkdirSync(RAW, { recursive: true });
  fs.writeFileSync(path.join(RAW, "games.json"), JSON.stringify(games));
  fs.writeFileSync(path.join(RAW, "drafts.json"), JSON.stringify(drafts));
  console.log(`Done: ${games.length} games, ${drafts.length} drafts.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
