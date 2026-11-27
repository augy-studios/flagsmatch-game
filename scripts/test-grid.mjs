#!/usr/bin/env node
// Tests Flag Grid (main-site/js/grid.js and the API's check on it): grids
// are the same for the same seed and always playable, logs round trip,
// honest plays pass and score what the page scores, forged ones are
// refused.
//
// Run: node scripts/test-grid.mjs

import { COUNTRIES } from "../main-site/js/countries.js";
import { TRAITS, COLOURS, MARKS, LANDLOCKED, coloursOf, marksOf } from "../main-site/js/traits.js";
import {
  CATEGORIES,
  CELLS,
  LIVES,
  MIN_GUESS_MS,
  applyGuess,
  buildGrid,
  checkGridLog,
  gridSeedFromText,
  hasMatching,
  judge,
  newGridSeed,
  newPlay,
  packGridLog,
  parseGridSeed,
  playOver,
  scoreGrid,
  unpackGridLog,
} from "../main-site/js/grid.js";
import { checkGrid } from "../main-site/api/_lib/verify.js";

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}
console.warn = () => {};

// The data.
check("a trait entry for every country", COUNTRIES.every((c) => TRAITS[c.code]));
check("only known colours", COUNTRIES.every((c) => coloursOf(c.code).every((x) => COLOURS.includes(x))));
check("only known marks", COUNTRIES.every((c) => marksOf(c.code).every((x) => MARKS.includes(x))));
check("every flag has two colours or more", COUNTRIES.every((c) => coloursOf(c.code).length >= 2));
check("landlocked codes are countries", [...LANDLOCKED].every((code) => TRAITS[code]));
check("category ids are unique", new Set(CATEGORIES.map((c) => c.id)).size === CATEGORIES.length);
check("every category has flags", CATEGORIES.every((c) => c.members.size >= 8), CATEGORIES.filter((c) => c.members.size < 8).map((c) => c.id).join(" "));
check("Japan is red and white with a circle", coloursOf("JP").join(" ") === "red white" && marksOf("JP").includes("circle"));

// Seeds.
const seed = parseGridSeed("fg bxk4-m9tr")?.seed;
check("a seed parses forgivingly", seed?.text === "FG-BXK4-M9TR");
check("a bare body parses", parseGridSeed("BXK4M9TR")?.seed?.text === "FG-BXK4-M9TR");
check("a bad seed is an error", parseGridSeed("FG-AEIO-U000")?.error === "bad");
check("only the canonical text reads back", gridSeedFromText("FG-BXK4-M9TR") && !gridSeedFromText("fg-bxk4-m9tr"));

// Grids.
const grid = buildGrid(seed);
const again = buildGrid(seed);
check("the same seed builds the same grid", JSON.stringify([grid.rows.map((r) => r.id), grid.cols.map((c) => c.id), grid.cells]) === JSON.stringify([again.rows.map((r) => r.id), again.cols.map((c) => c.id), again.cells]));
for (let i = 0; i < 2000; i++) {
  const g = buildGrid(newGridSeed());
  const cats = [...g.rows, ...g.cols];
  if (new Set(cats.map((c) => c.group)).size !== 6) check("six groups in a grid", false, g.seed.text);
  if (!g.cells.every((c) => c.length >= 1)) check("every cell has a flag", false, g.seed.text);
  if (!hasMatching(g.cells)) check("every grid can be filled", false, g.seed.text);
  if (cats.filter((c) => c.kind === "other").length > 1) check("one non-flag category at most", false, g.seed.text);
}

// An honest full play, one flag a cell, picked so they never clash.
function solve(g) {
  const owner = new Map();
  const tryCell = (cell, seen) => {
    for (const c of g.cells[cell]) {
      if (seen.has(c)) continue;
      seen.add(c);
      if (!owner.has(c) || tryCell(owner.get(c), seen)) {
        owner.set(c, cell);
        return true;
      }
    }
    return false;
  };
  g.cells.forEach((_, cell) => tryCell(cell, new Set()));
  const out = Array(CELLS);
  for (const [country, cell] of owner) out[cell] = country;
  return out;
}
const answer = solve(grid);
const wrong = COUNTRIES.findIndex((_, i) => !grid.cells[0].includes(i) && !answer.includes(i));

const play = newPlay();
check("a wrong guess costs a life", applyGuess(grid, play, 0, wrong, 3000) === "wrong" && play.lives === LIVES - 1);
check("the same wrong guess again is free", judge(grid, play, 0, wrong) === "again");
answer.forEach((country, cell) => applyGuess(grid, play, cell, country, 2000 + cell * 100));
check("a full grid is over", playOver(play));
check("a used flag is refused elsewhere", judge(grid, newPlayWith(answer[0]), 1, answer[0]) === "used" || !grid.cells[1].includes(answer[0]));
function newPlayWith(country) {
  const p = newPlay();
  p.filled[0] = country;
  return p;
}

const s = scoreGrid(grid, play);
check("full grid scores its bonus", s.right === 9 && s.bonus === 200 + 2 * 150, JSON.stringify(s));
const log = packGridLog(play.events);
const read = unpackGridLog(log, grid);
check("a log round trips", read && read.events.length === play.events.length && scoreGrid(grid, read.play).score === s.score);

const spent = play.events.reduce((t, e) => t + e.ms, 0);
const ok = checkGridLog(seed.text, log, spent + 5000);
check("an honest grid passes", ok.score === s.score && ok.correct === 9, JSON.stringify(ok));
check("the API's check agrees", checkGrid({ id: "t", seed: seed.text }, log, spent + 5000).score === s.score);

const refused = (fn) => {
  try {
    fn();
    return null;
  } catch (err) {
    return err.code;
  }
};
const forge = (events) => packGridLog(events);
check("a forged log is refused", refused(() => checkGrid({ id: "t", seed: seed.text }, "AQID", 60000)) === "implausible");
check("too quick a guess is refused", checkGridLog(seed.text, forge(play.events.map((e, i) => (i ? e : { ...e, ms: MIN_GUESS_MS - 10 }))), 60000).reason);
check("more time than the server saw is refused", checkGridLog(seed.text, log, spent - 6000).reason);
check("a flag used twice is refused", !unpackGridLog(forge([...play.events.slice(1, 3), { cell: 0, country: play.events[1].country, ms: 2000 }]), grid));
check("a filled cell guessed again is refused", !unpackGridLog(forge([play.events[1], { ...play.events[1], ms: 2000 }]), grid));
check("a wrong guess repeated is refused", !unpackGridLog(forge([play.events[0], play.events[0]]), grid));
const outOfLives = [];
let k = 0;
for (const c of COUNTRIES.keys()) {
  if (outOfLives.length === LIVES) break;
  if (!grid.cells[4].includes(c)) outOfLives.push({ cell: 4, country: c, ms: 2000 + k++ });
}
check("three wrong guesses end it", unpackGridLog(forge(outOfLives), grid)?.play.lives === 0);
check("nothing after the last life", !unpackGridLog(forge([...outOfLives, { cell: 0, country: answer[0], ms: 2000 }]), grid));
check("a log for another grid is refused", checkGridLog("FG-CDFG-HJKL", log, 60000).reason);
check("an empty grid scores nothing", checkGridLog(seed.text, packGridLog([]), 60000).score === 0);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("grid ok: traits, seeds, 2000 grids, logs, scoring and the API's check.");
