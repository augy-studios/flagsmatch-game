#!/usr/bin/env node
// Tests Pinpoint (main-site/js/pinpoint.js, its map data, and the API's
// check on it): every country can be pointed at, games are stable, logs
// round trip, honest games pass and score what the page scores, forged
// ones are refused.
//
// Run: node scripts/test-pinpoint.mjs

import { COUNTRIES } from "../main-site/js/countries.js";
import { MAP_WIDTH, MAP_HEIGHT, PATHS, POINTS, BOXES, DOTS } from "../main-site/js/mapdata.js";
import {
  NO_FLAG,
  MIN_PIN_MS,
  buildPin,
  buildPinSeed,
  checkPinLog,
  namePoints,
  packPinLog,
  parsePinSeed,
  pinSeedFromText,
  scorePin,
  unpackPinLog,
} from "../main-site/js/pinpoint.js";
import { checkPin } from "../main-site/api/_lib/verify.js";

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}
console.warn = () => {};

// The map.
const lost = COUNTRIES.filter((c) => !PATHS[c.code] && !DOTS.includes(c.code)).map((c) => c.code);
check("every country is an outline or a dot", !lost.length, lost.join(" "));
const off = COUNTRIES.filter((c) => {
  const [x, y] = POINTS[c.code] ?? [-1, -1];
  return !(x >= 0 && x <= MAP_WIDTH * 1.05 && y >= 0 && y <= MAP_HEIGHT);
}).map((c) => c.code);
check("every pointer is on the map", !off.length, off.join(" "));
check("every country has a box", COUNTRIES.every((c) => BOXES[c.code]?.length === 4));
const [ax0, , ax1] = BOXES.AU;
check("Australia is the mainland, not an islet", ax1 - ax0 > 800, `${ax1 - ax0}`);
check("Russia does not wrap the world", BOXES.RU[2] - BOXES.RU[0] < MAP_WIDTH * 0.6);
check("the Vatican is a dot", DOTS.includes("VA"));

// Seeds and games.
check("a full seed parses", parsePinSeed("mw10 bxk4 m9tr")?.seed?.text === "MW10-BXK4-M9TR");
check("a Peek seed is not a Pinpoint seed", parsePinSeed("PW10-BXK4-M9TR")?.error === "bad");
check("only canonical text reads back", pinSeedFromText("MW10-BXK4-M9TR") && !pinSeedFromText("mw10-bxk4-m9tr"));
const seed = buildPinSeed("W", 10, "BCDFGHJK");
const game = buildPin(seed);
check("ten countries, none twice", game.countries.length === 10 && new Set(game.countries).size === 10);
check("the same seed, the same game", JSON.stringify(buildPin(seed).countries) === JSON.stringify(game.countries));
check("a region's countries are from it", buildPin(buildPinSeed("F", 20, "BCDFGHJK")).countries.every((i) => COUNTRIES[i].region === "Africa"));

// An honest game.
const other = (a) => (a + 1) % COUNTRIES.length;
const entries = game.countries.map((answer, i) => {
  if (i === 1) return { names: [{ country: other(answer), ms: 3000 }, { country: answer, ms: 6000 }], nameEnd: "right", nameMs: 6000, flag: answer, flagMs: 9000 };
  if (i === 4) return { names: [], nameEnd: "gaveup", nameMs: 12000, flag: answer, flagMs: 4000 };
  if (i === 7) return { names: [{ country: answer, ms: 2500 }], nameEnd: "right", nameMs: 2500, flag: other(answer), flagMs: 7000 };
  if (i === 8) return { names: [{ country: answer, ms: 2500 }], nameEnd: "right", nameMs: 2500, flag: NO_FLAG, flagMs: 15000 };
  return { names: [{ country: answer, ms: 2000 + i * 500 }], nameEnd: "right", nameMs: 2000 + i * 500, flag: answer, flagMs: 3000 + i * 400 };
});
const local = scorePin(game, entries);
check("seven both right", local.correct === 7, `${local.correct}`);
check("a quick name is worth 200", namePoints({ names: [{ country: 0, ms: 2000 }], nameEnd: "right", nameMs: 2000 }) === 200);
check("a wrong name costs 15%", namePoints({ names: [{ country: 1, ms: 1000 }, { country: 0, ms: 2000 }], nameEnd: "right", nameMs: 2000 }) === 170);
const log = packPinLog(entries);
const back = unpackPinLog(log, game);
check("a log round trips", back && scorePin(game, back).score === local.score);
const spent = entries.reduce((t, e) => t + e.nameMs + e.flagMs, 0);
const ok = checkPinLog(seed.text, log, spent + 2000);
check("an honest game passes", ok.score === local.score && ok.correct === 7, JSON.stringify(ok.reason ?? ok.score));
check("the API's check agrees", checkPin({ id: "t", seed: seed.text }, log, spent + 2000).score === local.score);

// Forged.
const forged = (fn) => packPinLog(entries.map((e, i) => fn(e, i) ?? e));
const a0 = game.countries[0];
check("a forged log is refused", checkPinLog(seed.text, "AQID", 600000).reason);
check("too quick a name is refused", checkPinLog(seed.text, forged((e, i) => (i === 0 ? { ...e, names: [{ country: a0, ms: MIN_PIN_MS - 10 }], nameMs: MIN_PIN_MS - 10 } : null)), 600000).reason);
check("too quick a flag is refused", checkPinLog(seed.text, forged((e, i) => (i === 0 ? { ...e, flagMs: MIN_PIN_MS - 10 } : null)), 600000).reason);
check("more time than the server saw is refused", checkPinLog(seed.text, log, spent - 6000).reason);
check("right claimed for a wrong name is refused", !unpackPinLog(forged((e, i) => (i === 0 ? { ...e, names: [{ country: other(a0), ms: 2000 }], nameMs: 2000 } : null)), game));
check("a wrong name repeated is refused", !unpackPinLog(forged((e, i) => (i === 1 ? { ...e, names: [e.names[0], { ...e.names[0], ms: 4000 }, e.names[1]] } : null)), game));
check("a guess after the right one is refused", !unpackPinLog(forged((e, i) => (i === 0 ? { ...e, names: [{ country: a0, ms: 2000 }, { country: other(a0), ms: 2500 }], nameMs: 2500 } : null)), game));
check("given up with the right name in is refused", !unpackPinLog(forged((e, i) => (i === 0 ? { ...e, nameEnd: "gaveup" } : null)), game));
check("too few rounds is refused", !unpackPinLog(packPinLog(entries.slice(1)), game));
check("a log for another game is refused", checkPinLog("MW10-CDFG-HJKL", log, 600000).reason);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("pinpoint ok: the map, seeds, games, logs, scoring and the API's check.");
