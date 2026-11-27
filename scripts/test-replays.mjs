#!/usr/bin/env node
// Tests shared replays (main-site/js/replays.js and share.js's link
// reading): every game's honest log reads back, damaged ones do not, long
// links round trip, and short link codes are what the database accepts.
//
// Run: node scripts/test-replays.mjs

import { readReplay, longLink, fromLongLink, CODE_PATTERN, GAMES } from "../main-site/js/replays.js";
import { buildSeed, randomBody } from "../main-site/js/seed.js";
import { buildGame } from "../main-site/js/quiz.js";
import { packLog, entry } from "../main-site/js/log.js";
import { buildGrid, newGridSeed, newPlay, applyGuess, packGridLog } from "../main-site/js/grid.js";
import { buildPeek, newPeekSeed, packPeekLog } from "../main-site/js/peek.js";
import { buildPin, newPinSeed, packPinLog } from "../main-site/js/pinpoint.js";
import { codeFromPath } from "../main-site/js/share.js";

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}

// One honest replay of each game.
const cSeed = buildSeed("W", "N", 5, "BCDFGHJK");
const cGame = buildGame(cSeed);
const classic = { game: "classic", seed: cSeed.text, log: packLog(cGame.questions.map((q) => entry(q.options.indexOf(q.answer), 1500))), mode: "race" };

const gSeed = newGridSeed();
const grid = buildGrid(gSeed);
const play = newPlay();
applyGuess(grid, play, 0, grid.cells[0][0], 2500);
const gridReplay = { game: "grid", seed: gSeed.text, log: packGridLog(play.events), mode: null };

const pSeed = newPeekSeed("E", 5);
const peek = buildPeek(pSeed);
const peekReplay = {
  game: "peek",
  seed: pSeed.text,
  log: packPeekLog(peek.flags.map((f) => ({ guesses: [{ country: f, ms: 2000 }], end: "right", ms: 2000 }))),
  mode: null,
};

const mSeed = newPinSeed("A", 5);
const pin = buildPin(mSeed);
const pinReplay = {
  game: "pinpoint",
  seed: mSeed.text,
  log: packPinLog(pin.countries.map((c) => ({ names: [{ country: c, ms: 2000 }], nameEnd: "right", nameMs: 2000, flag: c, flagMs: 3000 }))),
  mode: null,
};

const all = [classic, gridReplay, peekReplay, pinReplay];
check("four games", GAMES.length === 4);
for (const r of all) {
  const read = readReplay(r);
  check(`${r.game} reads back`, read && read.game === r.game);
  check(`${r.game} with a damaged log does not`, !readReplay({ ...r, log: r.log.slice(0, -3) }));
  check(`${r.game} with another game's seed does not`, !readReplay({ ...r, seed: all.find((o) => o.game !== r.game).seed }));
  const back = fromLongLink(new URL(longLink("https://x.test", r)).searchParams);
  check(`${r.game} long link round trips`, back.game === r.game && back.seed === r.seed && back.log === r.log && (r.game !== "classic" || back.mode === r.mode));
}
check("classic keeps its old long links", !new URL(longLink("https://x.test", classic)).searchParams.has("game"));
check("an unknown game reads as nothing", !readReplay({ ...gridReplay, game: "chess" }));
check("a page address is not a long link", fromLongLink(new URLSearchParams("join=ABC")) === null);

// Short links.
for (let i = 0; i < 200; i++) if (!CODE_PATTERN.test(randomBody().slice(0, 6))) check("codes fit the pattern", false);
check("a short link's code reads", codeFromPath("/r/k7qm2x") === "K7QM2X");
check("other paths are not short links", codeFromPath("/leaderboard") === null && codeFromPath("/r/K7QM2X/extra") === null);

// The API's share and lookup, against a stand-in for Supabase's REST API
// on this machine: a ranked game's replay is verified only when it is that
// game exactly.
{
  const { createServer } = await import("node:http");
  const games = {
    "11111111-1111-4111-8111-111111111111": { mode: "grid", seed: gridReplay.seed, log: gridReplay.log, score: 640, correct: 1, server_seed: true },
    "22222222-2222-4222-8222-222222222222": { mode: "grid", seed: gridReplay.seed, log: gridReplay.log, score: 640, correct: 1, server_seed: false },
  };
  const replays = new Map();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const url = new URL(req.url, "http://x");
    const send = (data) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const path = url.pathname.replace("/rest/v1/", "");
    if (path === "rpc/flagsmatch_hit") return send(true);
    if (path === "rpc/flagsmatch_share_replay") {
      const b = JSON.parse(body);
      const key = `${b.p_game}|${b.p_seed}|${b.p_log}|${b.p_mode}`;
      for (const [code, r] of replays) if (r.key === key) return send(code);
      replays.set(b.p_code, { key, game: b.p_game, seed: b.p_seed, log: b.p_log, mode: b.p_mode, game_id: null, score: null, correct: null });
      return send(b.p_code);
    }
    if (path === "flagsmatch_games") {
      const row = games[url.searchParams.get("id").slice(3)];
      return send(row ? [row] : []);
    }
    if (path === "flagsmatch_replays" && req.method === "PATCH") {
      const r = replays.get(url.searchParams.get("code").slice(3));
      if (r && r.game_id === null) Object.assign(r, JSON.parse(body));
      return send(null);
    }
    if (path === "flagsmatch_replays") {
      const r = replays.get(url.searchParams.get("code").slice(3));
      return send(r ? [r] : []);
    }
    if (path === "flagsmatch_leaderboard") return send(url.searchParams.get("game_id") === "eq.11111111-1111-4111-8111-111111111111" ? [{ name: "Tester" }] : []);
    res.writeHead(404);
    res.end("[]");
  });
  await new Promise((r) => server.listen(0, r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.SUPABASE_SERVICE_KEY = "test";
  const share = (await import("../main-site/api/replay/share.js")).default;
  const lookup = (await import("../main-site/api/replay/index.js")).default;
  const call = async (handler, method, { body, query } = {}) => {
    let status = 0;
    let out = null;
    const res = { headersSent: false, setHeader() {}, status(s) { status = s; return this; }, json(d) { out = d; this.headersSent = true; } };
    await handler({ method, body, query, headers: {}, socket: {} }, res);
    return { status, out };
  };

  const plain = await call(share, "POST", { body: gridReplay });
  check("a replay gets a code", plain.status === 200 && CODE_PATTERN.test(plain.out.code) && plain.out.verified === false, JSON.stringify(plain));
  const again = await call(share, "POST", { body: gridReplay });
  check("the same replay keeps its code", again.out.code === plain.out.code);
  const before = await call(lookup, "GET", { query: { code: plain.out.code } });
  check("an unverified replay has no score", before.status === 200 && before.out.verified === null && before.out.log === gridReplay.log);
  const pasted = await call(share, "POST", { body: { ...gridReplay, game_id: "22222222-2222-4222-8222-222222222222" } });
  check("a pasted seed's game is not verified", pasted.out.verified === false);
  const other = await call(share, "POST", { body: { ...peekReplay, game_id: "11111111-1111-4111-8111-111111111111" } });
  check("another game's replay is not verified", other.out.verified === false);
  const ranked = await call(share, "POST", { body: { ...gridReplay, game_id: "11111111-1111-4111-8111-111111111111" } });
  check("a ranked game's own replay is verified", ranked.out.verified === true && ranked.out.code === plain.out.code);
  const after = await call(lookup, "GET", { query: { code: plain.out.code } });
  check("its link shows the checked score and name", after.out.verified?.score === 640 && after.out.verified?.name === "Tester", JSON.stringify(after.out.verified));
  const bad = await call(share, "POST", { body: { ...gridReplay, log: "AQID" } });
  check("a replay that does not play back is refused", bad.status === 400 && bad.out.error === "bad_replay");
  const missing = await call(lookup, "GET", { query: { code: "BBBBBB" } });
  check("an unknown code is not found", missing.status === 404);
  server.close();
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("replays ok: every game's replay reads back, long links round trip, codes fit.");
