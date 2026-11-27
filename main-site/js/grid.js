// Flag Grid: a 3 x 3 grid with a category on each row and column. Each
// cell wants a flag that fits both, and no flag can fill two cells. Wrong
// guesses cost lives; a cell scores more the fewer flags fit it.
//
// Pure, like quiz.js: no DOM. The API builds the same grid from the same
// seed, replays the log against it and works out the score itself.
//
// Seeds look like "FG-BXK4-M9TR": FG, then eight characters from seed.js's
// alphabet. The order of CATEGORIES and of COUNTRIES is part of every grid,
// so add categories at the end, and see traits.js before changing a flag.

import { COUNTRIES } from "./countries.js";
import { TRAITS, LANDLOCKED, coloursOf, marksOf } from "./traits.js";
import { BODY_LENGTH, hashString, isBody, randomBody, randomSource } from "./seed.js";
import { matchAnswer } from "./quiz.js";
import { CLOCK_SLACK_MS, MS_MAX, MS_STEP } from "./rules.js";

export const GRID_SIZE = 3;
export const CELLS = GRID_SIZE * GRID_SIZE;
export const LIVES = 3;

/* ---- categories ----
   kind keeps a grid varied (no more than MAX_PER_KIND of one kind, and
   one at most that is not about the flag itself), and
   group keeps a row and a column from being two takes on one question:
   "Red" and "No red" share a group, as do the five regions. */

const VOWELS = new Set(["A", "E", "I", "O", "U"]);
const hasColour = (c) => (i) => coloursOf(COUNTRIES[i].code).includes(c);
const hasMark = (m) => (i) => marksOf(COUNTRIES[i].code).includes(m);
const inRegion = (r) => (i) => COUNTRIES[i].region === r;
const colourCount = (test) => (i) => test(coloursOf(COUNTRIES[i].code).length);

const DEFS = [
  ["r-africa", "Africa", "region", "region", inRegion("Africa")],
  ["r-americas", "Americas", "region", "region", inRegion("Americas")],
  ["r-asia", "Asia", "region", "region", inRegion("Asia")],
  ["r-europe", "Europe", "region", "region", inRegion("Europe")],
  ["r-oceania", "Oceania", "region", "region", inRegion("Oceania")],

  ["c-red", "Red", "colour", "red", hasColour("red")],
  ["c-white", "White", "colour", "white", hasColour("white")],
  ["c-blue", "Blue", "colour", "blue", hasColour("blue")],
  ["c-green", "Green", "colour", "green", hasColour("green")],
  ["c-yellow", "Yellow", "colour", "yellow", hasColour("yellow")],
  ["c-black", "Black", "colour", "black", hasColour("black")],
  ["c-orange", "Orange", "colour", "orange", hasColour("orange")],
  ["n-red", "No red", "colour", "red", (i) => !hasColour("red")(i)],
  ["n-white", "No white", "colour", "white", (i) => !hasColour("white")(i)],
  ["n-blue", "No blue", "colour", "blue", (i) => !hasColour("blue")(i)],
  ["n-green", "No green", "colour", "green", (i) => !hasColour("green")(i)],
  ["n-yellow", "No yellow", "colour", "yellow", (i) => !hasColour("yellow")(i)],

  ["k-2", "Only 2 colours", "count", "count", colourCount((n) => n === 2)],
  ["k-3", "Exactly 3 colours", "count", "count", colourCount((n) => n === 3)],
  ["k-4", "4 or more colours", "count", "count", colourCount((n) => n >= 4)],

  ["m-star", "Stars", "mark", "star", hasMark("star")],
  ["m-crescent", "Crescent", "mark", "crescent", hasMark("crescent")],
  ["m-sun", "Sun", "mark", "sun", hasMark("sun")],
  ["m-cross", "Cross", "mark", "cross", hasMark("cross")],
  ["m-hstripes", "Horizontal stripes", "mark", "hstripes", hasMark("hstripes")],
  ["m-vstripes", "Vertical stripes", "mark", "vstripes", hasMark("vstripes")],
  ["m-tricolour", "Tricolour", "mark", "tricolour", hasMark("tricolour")],
  ["m-triangle", "Triangle", "mark", "triangle", hasMark("triangle")],
  ["m-diagonal", "Diagonal", "mark", "diagonal", hasMark("diagonal")],
  ["m-circle", "Circle", "mark", "circle", hasMark("circle")],
  ["m-emblem", "Emblem or coat of arms", "mark", "emblem", hasMark("emblem")],

  ["g-landlocked", "Landlocked", "other", "landlocked", (i) => LANDLOCKED.has(COUNTRIES[i].code)],
  ["a-ia", "Name ends in -ia", "other", "name-end", (i) => /ia$/i.test(COUNTRIES[i].name)],
  ["a-vowel", "Name starts with a vowel", "other", "name-start", (i) => VOWELS.has(COUNTRIES[i].name[0])],
];

// { id, label, kind, group, members: Set of country indices }
export const CATEGORIES = DEFS.map(([id, label, kind, group, test]) => ({
  id,
  label,
  kind,
  group,
  members: new Set(COUNTRIES.map((_, i) => i).filter(test)),
}));

export const categoryById = (id) => CATEGORIES.find((c) => c.id === id) ?? null;

if (Object.keys(TRAITS).length !== COUNTRIES.length) throw new Error("traits.js and countries.js disagree");

/* ---- seeds ---- */

const PREFIX = "FG";

const gridSeed = (body) => ({ body, text: `${PREFIX}-${body.slice(0, 4)}-${body.slice(4)}` });

export const newGridSeed = () => gridSeed(randomBody());

// Whatever was typed or pasted: "FG-BXK4-M9TR", without dashes, any case,
// or the bare eight. { seed } or { error } or null for an empty field.
export function parseGridSeed(input) {
  let raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!raw) return null;
  if (raw.length === BODY_LENGTH + PREFIX.length && raw.startsWith(PREFIX)) raw = raw.slice(PREFIX.length);
  if (raw.length !== BODY_LENGTH || !isBody(raw)) return { error: "bad" };
  return { seed: gridSeed(raw) };
}

// The canonical text back to a seed, for the API. null unless exact.
export function gridSeedFromText(text) {
  const parsed = parseGridSeed(text);
  return parsed?.seed && parsed.seed.text === text ? parsed.seed : null;
}

/* ---- building a grid ---- */

// A cell this crowded is no question at all.
const CELL_MAX = 40;
const MAX_PER_KIND = { region: 1, colour: 3, count: 1, mark: 3, other: 1 };
const ATTEMPTS = 20000;

// Whether every cell can have its own flag: a matching of cells to
// countries, by augmenting paths. Nine cells, so this is quick.
export function hasMatching(cells) {
  const owner = new Map(); // country -> cell
  const tryCell = (cell, seen) => {
    for (const country of cells[cell]) {
      if (seen.has(country)) continue;
      seen.add(country);
      if (!owner.has(country) || tryCell(owner.get(country), seen)) {
        owner.set(country, cell);
        return true;
      }
    }
    return false;
  };
  return cells.every((_, cell) => tryCell(cell, new Set()));
}

const intersect = (a, b) => [...a.members].filter((i) => b.members.has(i)).sort((x, y) => x - y);

// { seed, rows, cols, cells } where rows and cols are categories and cells
// are each cell's fitting country indices, row by row. Always the same grid
// for the same seed.
export function buildGrid(seed) {
  const rand = randomSource(hashString(`grid|${seed.text}`));
  const pickIndex = (n) => rand() % n;

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const chosen = [];
    const groups = new Set();
    const kinds = {};
    let tries = 0;
    while (chosen.length < GRID_SIZE * 2 && tries++ < 60) {
      const c = CATEGORIES[pickIndex(CATEGORIES.length)];
      if (groups.has(c.group) || (kinds[c.kind] ?? 0) >= MAX_PER_KIND[c.kind]) continue;
      groups.add(c.group);
      kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
      chosen.push(c);
    }
    if (chosen.length < GRID_SIZE * 2) continue;
    const rows = chosen.slice(0, GRID_SIZE);
    const cols = chosen.slice(GRID_SIZE);
    const cells = [];
    for (const r of rows) for (const c of cols) cells.push(intersect(r, c));
    if (cells.some((cell) => cell.length < 1 || cell.length > CELL_MAX)) continue;
    if (!hasMatching(cells)) continue;
    return { seed, rows, cols, cells };
  }
  // Never reached with the categories above; the tests build thousands.
  throw new Error(`no grid for ${seed.text}`);
}

export const cellLabel = (grid, cell) =>
  `${grid.rows[Math.floor(cell / GRID_SIZE)].label} · ${grid.cols[cell % GRID_SIZE].label}`;

/* ---- playing ----
   A play is a list of events, one per guess that counted: { cell, country,
   ms }, ms being the time since the previous event (or since the grid
   showed). A guess naming no country, a country already in the grid, or a
   wrong country already tried in that cell costs nothing and is not an
   event. */

export const newPlay = () => ({ filled: Array(CELLS).fill(-1), tried: Array.from({ length: CELLS }, () => new Set()), lives: LIVES, events: [] });

export const playOver = (play) => play.lives <= 0 || play.filled.every((c) => c >= 0);

// How a guess at a cell would go, without changing anything: "right",
// "wrong" (costs a life), or a free "unknown", "used" (already in the
// grid), "again" (already tried here) or "filled".
export function judge(grid, play, cell, country) {
  if (play.filled[cell] >= 0) return "filled";
  if (!Number.isInteger(country) || country < 0 || country >= COUNTRIES.length) return "unknown";
  if (play.filled.includes(country)) return "used";
  if (grid.cells[cell].includes(country)) return "right";
  if (play.tried[cell].has(country)) return "again";
  return "wrong";
}

// A typed guess as a country index, or -1. The picker sends the country's
// own name, so this matches it exactly.
export const guessCountry = (text) => matchAnswer(text);

// Records a guess that counts. Returns the verdict; only "right" and
// "wrong" change the play.
export function applyGuess(grid, play, cell, country, ms) {
  const verdict = judge(grid, play, cell, country);
  if (verdict !== "right" && verdict !== "wrong") return verdict;
  if (verdict === "right") play.filled[cell] = country;
  else {
    play.tried[cell].add(country);
    play.lives--;
  }
  play.events.push({ cell, country, ms: quantiseMs(ms) });
  return verdict;
}

const quantiseMs = (ms) => Math.max(0, Math.min(MS_MAX, Math.round((Number.isFinite(ms) ? ms : 0) / MS_STEP) * MS_STEP));

/* ---- the log ----
   One version byte, then four bytes an event: the cell, the country's
   index, and the time in 10 ms units as two bytes. Base64url. */

const LOG_VERSION = 1;
const MAX_EVENTS = CELLS + LIVES;
export const GRID_LOG_MAX_CHARS = Math.ceil(((1 + MAX_EVENTS * 4) * 4) / 3) + 4;

export function packGridLog(events) {
  const bytes = [LOG_VERSION];
  for (const { cell, country, ms } of events) {
    const units = Math.round(quantiseMs(ms) / MS_STEP);
    bytes.push(cell, country, units >> 8, units & 255);
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// The events a packed log stands for, or null if it is damaged or not a
// play no one could make on this grid: a filled cell guessed again, a
// country used twice, a wrong guess repeated, anything after the end.
// Returns { events, play }.
export function unpackGridLog(packed, grid) {
  if (typeof packed !== "string" || packed.length > GRID_LOG_MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(packed)) return null;
  let bytes;
  try {
    bytes = Uint8Array.from(atob(packed.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes[0] !== LOG_VERSION || (bytes.length - 1) % 4 !== 0) return null;
  const play = newPlay();
  for (let at = 1; at < bytes.length; at += 4) {
    if (playOver(play)) return null;
    const cell = bytes[at];
    const country = bytes[at + 1];
    const ms = ((bytes[at + 2] << 8) | bytes[at + 3]) * MS_STEP;
    if (cell >= CELLS || country >= COUNTRIES.length) return null;
    const verdict = applyGuess(grid, play, cell, country, ms);
    if (verdict !== "right" && verdict !== "wrong") return null;
  }
  return { events: play.events, play };
}

/* ---- scoring ----
   Integers, the same on the page and the server.

     each right cell   100, plus 400 / (flags that fit it): a cell only one
                       flag fits is worth 500, one that 20 fit 120
     speed             up to 100 a right cell: all of it if the whole play
                       took 60 s or less, none at 5 min
     a full grid       +200, and +150 for each life left */

const CELL_BASE = 100;
const RARITY = 400;
const SPEED_MAX = 100;
const SPEED_FULL_MS = 60000;
const SPEED_NONE_MS = 300000;
const FULL_BONUS = 200;
const LIFE_BONUS = 150;

export const cellPoints = (grid, cell) => CELL_BASE + Math.floor(RARITY / grid.cells[cell].length);

export function speedShare(ms) {
  if (ms <= SPEED_FULL_MS) return SPEED_MAX;
  if (ms >= SPEED_NONE_MS) return 0;
  return Math.floor((SPEED_MAX * (SPEED_NONE_MS - ms)) / (SPEED_NONE_MS - SPEED_FULL_MS));
}

export function scoreGrid(grid, play) {
  const right = play.filled.filter((c) => c >= 0).length;
  const ms = play.events.reduce((t, e) => t + e.ms, 0);
  const cells = play.filled.reduce((t, c, cell) => t + (c >= 0 ? cellPoints(grid, cell) : 0), 0);
  const speed = right * speedShare(ms);
  const full = right === CELLS;
  const bonus = full ? FULL_BONUS + play.lives * LIFE_BONUS : 0;
  return { score: cells + speed + bonus, cells, speed, bonus, right, lives: play.lives, ms };
}

/* ---- the API's check ----
   Quicker than this from one guess to the next, nobody read the grid and
   picked a flag. */
export const MIN_GUESS_MS = 500;

// { score, correct } for a log that holds up, or { reason } for one that
// does not. elapsedMs is the server's time from the start ticket to now.
export function checkGridLog(seedText, packed, elapsedMs) {
  const seed = gridSeedFromText(seedText);
  if (!seed) return { reason: "seed does not read" };
  const grid = buildGrid(seed);
  const read = unpackGridLog(packed, grid);
  if (!read) return { reason: "log does not replay on the grid" };
  let spent = 0;
  for (const [i, e] of read.events.entries()) {
    if (e.ms < MIN_GUESS_MS) return { reason: `guess ${i}: ${e.ms} ms` };
    spent += e.ms;
  }
  if (spent > elapsedMs + CLOCK_SLACK_MS) return { reason: `${spent} ms guessing in ${elapsedMs} ms` };
  const s = scoreGrid(grid, read.play);
  return { score: s.score, correct: s.right };
}
