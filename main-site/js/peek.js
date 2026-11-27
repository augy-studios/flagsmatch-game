// Flag Peek: name a flag while it shows itself a patch at a time. A new
// patch opens every PATCH_MS, scattered anywhere on the stage, and the
// sooner the right name comes the more it is worth.
//
// Pure, like quiz.js: the API builds the same game from the same seed,
// replays the log and works out the score.
//
// Seeds look like "PW10-BXK4-M9TR": P, the region (as in seed.js), the
// number of flags, then eight characters from seed.js's alphabet.

import { COUNTRIES } from "./countries.js";
import { REGIONS, maxCount, regionPool, CLOCK_SLACK_MS, MS_MAX, MS_STEP } from "./rules.js";
import { BODY_LENGTH, hashString, isBody, randomBody, randomSource } from "./seed.js";

export const PATCHES = 8;
export const PATCH_MS = 3000;
// The last patch opens here; the flag then has until FLAG_MS.
export const ALL_SHOWN_MS = (PATCHES - 1) * PATCH_MS;
export const FLAG_MS = ALL_SHOWN_MS + 9000;
export const MISS_COST = 15;
export const HELP_FLOOR = 10;

// How many patches show this long after the flag came up.
export const patchesAt = (ms) => Math.min(PATCHES, 1 + Math.floor(Math.max(0, ms) / PATCH_MS));

/* ---- seeds ---- */

export function buildPeekSeed(region, count, body) {
  if (!REGIONS.some((r) => r.id === region)) return null;
  if (!Number.isInteger(count) || count < 1 || count > maxCount(region)) return null;
  if (!isBody(body)) return null;
  return { region, count, body, text: `P${region}${count}-${body.slice(0, 4)}-${body.slice(4)}` };
}

export const newPeekSeed = (region, count) => buildPeekSeed(region, count, randomBody());

// Forgiving about case, spaces and dashes. A full seed carries its own
// region and count; a bare eight takes `fallback`'s. { seed, bare } or
// { error } or null for an empty field.
export function parsePeekSeed(input, fallback = null) {
  const raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!raw) return null;
  if (raw.length < BODY_LENGTH) return { error: "bad" };
  const body = raw.slice(-BODY_LENGTH);
  if (!isBody(body)) return { error: "bad" };
  const prefix = raw.slice(0, -BODY_LENGTH);
  if (!prefix) {
    const seed = fallback && buildPeekSeed(fallback.region, fallback.count, body);
    return seed ? { seed, bare: true } : { error: fallback ? "count" : "bad" };
  }
  const m = /^P([A-Z])(\d{1,3})$/.exec(prefix);
  if (!m) return { error: "bad" };
  const seed = buildPeekSeed(m[1], Number(m[2]), body);
  if (seed) return { seed, bare: false };
  return { error: REGIONS.some((r) => r.id === m[1]) ? "count" : "bad" };
}

export function peekSeedFromText(text) {
  const parsed = parsePeekSeed(text);
  return parsed?.seed && !parsed.bare && parsed.seed.text === text ? parsed.seed : null;
}

/* ---- a game ---- */

function shuffled(list, rand) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand() % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// { seed, flags: [country index] }. No flag twice.
export function buildPeek(seed) {
  const rand = randomSource(hashString(`peek|${seed.text}`));
  return { seed, flags: shuffled(regionPool(seed.region), rand).slice(0, seed.count) };
}

// Where flag `i`'s patches open, as { x, y }: each patch's top left on the
// flag, as fractions of its width and height. The flag lies hidden where it
// is shown whole at the end, and a patch shows just the part of it under
// that spot. Drawn by the page only; the score never depends on it.
export const PATCH_FILL = 0.78; // a patch's side, as a share of its slot's shorter side
export function patchLayout(seed, i) {
  const rand = randomSource(hashString(`peek-patches|${seed.text}|${i}`));
  const unit = () => (rand() % 10000) / 10000;
  // The flag is a 4 x 2 grid of slots, shuffled, each patch jittered in
  // its slot, so they spread out, never pile up and never leave the flag.
  const slots = shuffled(Array.from({ length: PATCHES }, (_, k) => k), rand);
  return slots.map((slot) => ({
    x: ((slot % 4) + unit() * (1 - PATCH_FILL)) / 4,
    y: (Math.floor(slot / 4) + unit() * (1 - PATCH_FILL)) / 2,
  }));
}

/* ---- playing ----
   A flag's entry: { guesses: [{ country, ms }], end, ms }. guesses are
   the guesses that named a country, ms since the flag came up; end is
   "right" (the last guess was right), "skip" or "timeout"; ms is when the
   flag ended. A name that is no country, or a country already guessed for
   this flag, is free and not kept. */

export const quantise = (ms) => Math.max(0, Math.min(MS_MAX, Math.round((Number.isFinite(ms) ? ms : 0) / MS_STEP) * MS_STEP));

// How a guess at flag `answer` goes: "right", "wrong", "again" or
// "unknown". Only "wrong" costs anything.
export function judgePeek(answer, guesses, country) {
  if (!Number.isInteger(country) || country < 0 || country >= COUNTRIES.length) return "unknown";
  if (country === answer) return "right";
  return guesses.some((g) => g.country === country) ? "again" : "wrong";
}

/* ---- the log ----
   One version byte, then for each flag: how many guesses, three bytes a
   guess (the country, then its time in 10 ms units), an end byte (0 right,
   1 skip, 2 timeout), and the end's time in two bytes. Base64url. */

const LOG_VERSION = 1;
const ENDS = ["right", "skip", "timeout"];
// More wrong guesses than this on one flag are long past the floor.
const MAX_GUESSES = 30;
export const PEEK_LOG_MAX_CHARS = 16000;

export function packPeekLog(entries) {
  const bytes = [LOG_VERSION];
  const ms2 = (ms) => {
    const units = Math.round(quantise(ms) / MS_STEP);
    bytes.push(units >> 8, units & 255);
  };
  for (const e of entries) {
    const guesses = e.guesses.slice(-MAX_GUESSES);
    bytes.push(guesses.length);
    for (const g of guesses) {
      bytes.push(g.country);
      ms2(g.ms);
    }
    bytes.push(ENDS.indexOf(e.end));
    ms2(e.ms);
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// The entries a log stands for, checked against the game: one per flag,
// guesses in time order, wrong ones wrong and never repeated, a right
// guess only last, nothing past the flag's time. null if anything is off.
export function unpackPeekLog(packed, game) {
  if (typeof packed !== "string" || packed.length > PEEK_LOG_MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(packed)) return null;
  let bytes;
  try {
    bytes = Uint8Array.from(atob(packed.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes[0] !== LOG_VERSION) return null;
  const entries = [];
  let at = 1;
  const ms2 = () => ((bytes[at++] << 8) | bytes[at++]) * MS_STEP;
  while (at < bytes.length) {
    if (entries.length >= game.flags.length) return null;
    const answer = game.flags[entries.length];
    const n = bytes[at++];
    if (n > MAX_GUESSES || at + n * 3 + 3 > bytes.length) return null;
    const guesses = [];
    let last = 0;
    for (let k = 0; k < n; k++) {
      const country = bytes[at++];
      const ms = ms2();
      if (ms < last || ms > FLAG_MS) return null;
      const verdict = judgePeek(answer, guesses, country);
      if (verdict === "unknown" || verdict === "again") return null;
      if (verdict === "right" && k !== n - 1) return null;
      guesses.push({ country, ms });
      last = ms;
    }
    const end = ENDS[bytes[at++]];
    const ms = ms2();
    if (!end || ms < last || ms > FLAG_MS) return null;
    const rightLast = n > 0 && guesses[n - 1].country === answer;
    if ((end === "right") !== rightLast) return null;
    if (end === "right" && ms !== guesses[n - 1].ms) return null;
    if (end === "timeout" && ms !== FLAG_MS) return null;
    entries.push({ guesses, end, ms });
  }
  return entries.length === game.flags.length ? entries : null;
}

/* ---- scoring ----
   Integers, the same on the page and the server.

     each right flag   100, plus up to 400 for speed: all of it at once,
                       none once the last patch is open
     wrong guesses     -15% of the flag each, never below 10%
     the game          10 x right flags x accuracy */

const BASE = 100;
const SPEED_MAX = 400;
const GAME_BONUS = 10;

export function flagPoints(ms, misses) {
  const speed = ms >= ALL_SHOWN_MS ? 0 : Math.floor((SPEED_MAX * (ALL_SHOWN_MS - ms)) / ALL_SHOWN_MS);
  const help = Math.max(HELP_FLOOR, 100 - misses * MISS_COST);
  return Math.floor(((BASE + speed) * help) / 100);
}

export function scorePeek(game, entries, { done = entries.length === game.flags.length } = {}) {
  let total = 0;
  let correct = 0;
  const flags = entries.map((e) => {
    if (e.end !== "right") return { right: false, points: 0 };
    const points = flagPoints(e.ms, e.guesses.length - 1);
    total += points;
    correct++;
    return { right: true, points };
  });
  const count = game.flags.length;
  const bonus = done && count ? Math.floor((GAME_BONUS * correct * correct) / count) : 0;
  return { score: total + bonus, flags, bonus, correct, count };
}

/* ---- the API's check ---- */

// Quicker than this, nobody looked at the patch and picked a name.
export const MIN_PEEK_GUESS_MS = 500;

export function checkPeekLog(seedText, packed, elapsedMs) {
  const seed = peekSeedFromText(seedText);
  if (!seed) return { reason: "seed does not read" };
  const game = buildPeek(seed);
  const entries = unpackPeekLog(packed, game);
  if (!entries) return { reason: "log does not replay on the game" };
  let spent = 0;
  for (const [i, e] of entries.entries()) {
    if (e.guesses.length && e.guesses[0].ms < MIN_PEEK_GUESS_MS) return { reason: `flag ${i}: guessed at ${e.guesses[0].ms} ms` };
    if (e.end === "skip" && e.ms < MIN_PEEK_GUESS_MS / 2) return { reason: `flag ${i}: skipped at ${e.ms} ms` };
    spent += e.ms;
  }
  if (spent > elapsedMs + CLOCK_SLACK_MS) return { reason: `${spent} ms playing in ${elapsedMs} ms` };
  const s = scorePeek(game, entries);
  return { score: s.score, correct: s.correct, game };
}
