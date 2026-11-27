#!/usr/bin/env node
// Tests Flag Peek (main-site/js/peek.js and the API's check on it): seeds
// and games are stable, logs round trip, honest games pass and score what
// the page scores, forged ones are refused.
//
// Run: node scripts/test-peek.mjs

import { COUNTRIES } from "../main-site/js/countries.js";
import {
  ALL_SHOWN_MS,
  FLAG_MS,
  MIN_PEEK_GUESS_MS,
  PATCHES,
  buildPeek,
  buildPeekSeed,
  checkPeekLog,
  flagPoints,
  packPeekLog,
  parsePeekSeed,
  PATCH_FILL,
  patchLayout,
  patchesAt,
  peekSeedFromText,
  scorePeek,
  unpackPeekLog,
} from "../main-site/js/peek.js";
import { checkPeek } from "../main-site/api/_lib/verify.js";

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}
console.warn = () => {};

// Seeds.
check("a full seed parses", parsePeekSeed("pw10 bxk4 m9tr")?.seed?.text === "PW10-BXK4-M9TR");
check("a bare body takes the settings", parsePeekSeed("BXK4M9TR", { region: "E", count: 5 })?.seed?.text === "PE5-BXK4-M9TR");
check("too many flags for the region", parsePeekSeed("PO40-BXK4-M9TR")?.error === "count");
check("a classic seed is not a Peek seed", parsePeekSeed("WN10-BXK4-M9TR")?.error === "bad");
check("only canonical text reads back", peekSeedFromText("PW10-BXK4-M9TR") && !peekSeedFromText("pw10-bxk4-m9tr"));

// Games.
const seed = buildPeekSeed("W", 10, "BCDFGHJK");
const game = buildPeek(seed);
check("ten flags, none twice", game.flags.length === 10 && new Set(game.flags).size === 10);
check("the same seed, the same flags", JSON.stringify(buildPeek(seed).flags) === JSON.stringify(game.flags));
const europe = buildPeek(buildPeekSeed("E", 20, "BCDFGHJK"));
check("a region's flags are from it", europe.flags.every((i) => COUNTRIES[i].region === "Europe"));
const layout = patchLayout(seed, 0);
check("eight patches, inside the flag", layout.length === PATCHES && layout.every((p) => p.x >= 0 && p.x + PATCH_FILL / 4 <= 1 && p.y >= 0 && p.y + PATCH_FILL / 2 <= 1));
check("patches open on time", patchesAt(0) === 1 && patchesAt(2999) === 1 && patchesAt(3000) === 2 && patchesAt(ALL_SHOWN_MS) === PATCHES && patchesAt(60000) === PATCHES);
check("straight away is worth 500", flagPoints(0, 0) === 500);
check("all patches open is worth 100", flagPoints(ALL_SHOWN_MS, 0) === 100);
check("wrong guesses cost 15% each", flagPoints(0, 2) === 350 && flagPoints(0, 20) === 50);

// An honest game: some right first time, one after a wrong guess, a skip
// and a timeout.
const other = (answer) => (answer + 1) % COUNTRIES.length;
const entries = game.flags.map((answer, i) => {
  if (i === 3) return { guesses: [], end: "skip", ms: 4000 };
  if (i === 6) return { guesses: [{ country: other(answer), ms: 5000 }], end: "timeout", ms: FLAG_MS };
  if (i === 2) return { guesses: [{ country: other(answer), ms: 2500 }, { country: answer, ms: 7000 }], end: "right", ms: 7000 };
  const ms = 1500 + i * 1000;
  return { guesses: [{ country: answer, ms }], end: "right", ms };
});
const local = scorePeek(game, entries);
check("eight right", local.correct === 8);
const log = packPeekLog(entries);
const back = unpackPeekLog(log, game);
check("a log round trips", back && scorePeek(game, back).score === local.score);
const spent = entries.reduce((t, e) => t + e.ms, 0);
const ok = checkPeekLog(seed.text, log, spent + 2000);
check("an honest game passes", ok.score === local.score && ok.correct === 8, JSON.stringify({ ok: ok.reason ?? ok.score, local: local.score }));
check("the API's check agrees", checkPeek({ id: "t", seed: seed.text }, log, spent + 2000).score === local.score);

// Forged.
const forged = (fn) => packPeekLog(entries.map((e, i) => fn(e, i) ?? e));
const answer0 = game.flags[0];
check("a forged log is refused", checkPeekLog(seed.text, "AQID", 600000).reason);
check("too quick a guess is refused", checkPeekLog(seed.text, forged((e, i) => (i === 0 ? { guesses: [{ country: answer0, ms: MIN_PEEK_GUESS_MS - 10 }], end: "right", ms: MIN_PEEK_GUESS_MS - 10 } : null)), 600000).reason);
check("more time than the server saw is refused", checkPeekLog(seed.text, log, spent - 6000).reason);
check("right claimed for a wrong country is refused", !unpackPeekLog(forged((e, i) => (i === 0 ? { guesses: [{ country: other(answer0), ms: 2000 }], end: "right", ms: 2000 } : null)), game));
check("a wrong guess repeated is refused", !unpackPeekLog(forged((e, i) => (i === 6 ? { guesses: [e.guesses[0], { ...e.guesses[0], ms: 6000 }], end: "timeout", ms: FLAG_MS } : null)), game));
check("a guess after the right one is refused", !unpackPeekLog(forged((e, i) => (i === 0 ? { guesses: [{ country: answer0, ms: 2000 }, { country: other(answer0), ms: 2500 }], end: "right", ms: 2500 } : null)), game));
check("past the flag's time is refused", !unpackPeekLog(forged((e, i) => (i === 0 ? { guesses: [{ country: answer0, ms: FLAG_MS + 100 }], end: "right", ms: FLAG_MS + 100 } : null)), game));
check("a timeout before the time is refused", !unpackPeekLog(forged((e, i) => (i === 0 ? { guesses: [], end: "timeout", ms: 5000 } : null)), game));
check("too few flags is refused", !unpackPeekLog(packPeekLog(entries.slice(1)), game));
check("a log for another game is refused", checkPeekLog("PW10-CDFG-HJKL", log, 600000).reason);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("peek ok: seeds, games, patches, logs, scoring and the API's check.");
