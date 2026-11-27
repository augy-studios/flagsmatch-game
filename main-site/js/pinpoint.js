// Pinpoint: the map points at a country; name it, then find its flag
// among all of them by what is on it. Each round is two halves, the name
// and the flag, worth up to 200 each.
//
// Pure, like quiz.js, and without the map: the API builds the same game
// from the same seed, replays the log and works out the score.
//
// Seeds look like "MW10-BXK4-M9TR": M, the region (as in seed.js), the
// number of countries, then eight characters from seed.js's alphabet.

import { COUNTRIES } from "./countries.js";
import { REGIONS, maxCount, regionPool, CLOCK_SLACK_MS, MS_MAX, MS_STEP } from "./rules.js";
import { BODY_LENGTH, hashString, isBody, randomBody, randomSource } from "./seed.js";

export const MISS_COST = 15;
export const HELP_FLOOR = 10;
export const NO_FLAG = -1;

/* ---- seeds ---- */

export function buildPinSeed(region, count, body) {
  if (!REGIONS.some((r) => r.id === region)) return null;
  if (!Number.isInteger(count) || count < 1 || count > maxCount(region)) return null;
  if (!isBody(body)) return null;
  return { region, count, body, text: `M${region}${count}-${body.slice(0, 4)}-${body.slice(4)}` };
}

export const newPinSeed = (region, count) => buildPinSeed(region, count, randomBody());

// As parsePeekSeed: { seed, bare } or { error } or null for an empty field.
export function parsePinSeed(input, fallback = null) {
  const raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!raw) return null;
  if (raw.length < BODY_LENGTH) return { error: "bad" };
  const body = raw.slice(-BODY_LENGTH);
  if (!isBody(body)) return { error: "bad" };
  const prefix = raw.slice(0, -BODY_LENGTH);
  if (!prefix) {
    const seed = fallback && buildPinSeed(fallback.region, fallback.count, body);
    return seed ? { seed, bare: true } : { error: fallback ? "count" : "bad" };
  }
  const m = /^M([A-Z])(\d{1,3})$/.exec(prefix);
  if (!m) return { error: "bad" };
  const seed = buildPinSeed(m[1], Number(m[2]), body);
  if (seed) return { seed, bare: false };
  return { error: REGIONS.some((r) => r.id === m[1]) ? "count" : "bad" };
}

export function pinSeedFromText(text) {
  const parsed = parsePinSeed(text);
  return parsed?.seed && !parsed.bare && parsed.seed.text === text ? parsed.seed : null;
}

// { seed, countries: [country index] }. None twice.
export function buildPin(seed) {
  const rand = randomSource(hashString(`pinpoint|${seed.text}`));
  const out = [...regionPool(seed.region)];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand() % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return { seed, countries: out.slice(0, seed.count) };
}

/* ---- playing ----
   A round's entry: { names, nameEnd, nameMs, flag, flagMs }. names are
   the name guesses that named a country, ms since the map pointed; nameEnd
   is "right" (the last was right) or "gaveup"; nameMs is when the name
   half ended. flag is the flag picked (a country index, or NO_FLAG for
   none), flagMs how long after the flag half began. */

export const quantise = (ms) => Math.max(0, Math.min(MS_MAX, Math.round((Number.isFinite(ms) ? ms : 0) / MS_STEP) * MS_STEP));

// "right", "wrong", "again" or "unknown"; only "wrong" costs anything.
export function judgeName(answer, names, country) {
  if (!Number.isInteger(country) || country < 0 || country >= COUNTRIES.length) return "unknown";
  if (country === answer) return "right";
  return names.some((g) => g.country === country) ? "again" : "wrong";
}

/* ---- the log ----
   One version byte, then for each round: how many name guesses, three
   bytes a guess (the country, its time in 10 ms units), the name's end (0
   right, 1 given up) and its time, the flag picked (255 for none) and its
   time. Base64url. */

const LOG_VERSION = 1;
const NAME_ENDS = ["right", "gaveup"];
const NONE_BYTE = 255;
const MAX_NAMES = 30;
export const PIN_LOG_MAX_CHARS = 16000;

export function packPinLog(entries) {
  const bytes = [LOG_VERSION];
  const ms2 = (ms) => {
    const units = Math.round(quantise(ms) / MS_STEP);
    bytes.push(units >> 8, units & 255);
  };
  for (const e of entries) {
    const names = e.names.slice(-MAX_NAMES);
    bytes.push(names.length);
    for (const g of names) {
      bytes.push(g.country);
      ms2(g.ms);
    }
    bytes.push(NAME_ENDS.indexOf(e.nameEnd));
    ms2(e.nameMs);
    bytes.push(e.flag === NO_FLAG ? NONE_BYTE : e.flag);
    ms2(e.flagMs);
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// The entries a log stands for, checked against the game, or null.
export function unpackPinLog(packed, game) {
  if (typeof packed !== "string" || packed.length > PIN_LOG_MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(packed)) return null;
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
    if (entries.length >= game.countries.length) return null;
    const answer = game.countries[entries.length];
    const n = bytes[at++];
    if (n > MAX_NAMES || at + n * 3 + 6 > bytes.length) return null;
    const names = [];
    let last = 0;
    for (let k = 0; k < n; k++) {
      const country = bytes[at++];
      const ms = ms2();
      if (ms < last) return null;
      const verdict = judgeName(answer, names, country);
      if (verdict === "unknown" || verdict === "again") return null;
      if (verdict === "right" && k !== n - 1) return null;
      names.push({ country, ms });
      last = ms;
    }
    const nameEnd = NAME_ENDS[bytes[at++]];
    const nameMs = ms2();
    const flagByte = bytes[at++];
    const flagMs = ms2();
    if (!nameEnd || nameMs < last) return null;
    const rightLast = n > 0 && names[n - 1].country === answer;
    if ((nameEnd === "right") !== rightLast) return null;
    if (nameEnd === "right" && nameMs !== names[n - 1].ms) return null;
    if (flagByte !== NONE_BYTE && flagByte >= COUNTRIES.length) return null;
    entries.push({ names, nameEnd, nameMs, flag: flagByte === NONE_BYTE ? NO_FLAG : flagByte, flagMs });
  }
  return entries.length === game.countries.length ? entries : null;
}

/* ---- scoring ----
   Integers, the same on the page and the server.

     the name    100, plus up to 100 for speed: all of it within 5 s of
                 the map pointing, none at 30 s; -15% for each wrong
                 guess, never below 10%. Nothing if given up.
     the flag    100, plus up to 100 for speed: all of it within 5 s,
                 none at 40 s. Nothing for the wrong flag, or none.
     the game    10 x rounds with both right x accuracy */

const BASE = 100;
const SPEED_MAX = 100;
const NAME_FULL_MS = 5000;
const NAME_NONE_MS = 30000;
const FLAG_FULL_MS = 5000;
const FLAG_NONE_MS = 40000;
const GAME_BONUS = 10;

const speed = (ms, full, none) => (ms <= full ? SPEED_MAX : ms >= none ? 0 : Math.floor((SPEED_MAX * (none - ms)) / (none - full)));

export function namePoints(e) {
  if (e.nameEnd !== "right") return 0;
  const help = Math.max(HELP_FLOOR, 100 - (e.names.length - 1) * MISS_COST);
  return Math.floor(((BASE + speed(e.nameMs, NAME_FULL_MS, NAME_NONE_MS)) * help) / 100);
}

export function flagPoints(e, answer) {
  return e.flag === answer ? BASE + speed(e.flagMs, FLAG_FULL_MS, FLAG_NONE_MS) : 0;
}

export function scorePin(game, entries, { done = entries.length === game.countries.length } = {}) {
  let total = 0;
  let correct = 0;
  const rounds = entries.map((e, i) => {
    const answer = game.countries[i];
    const name = namePoints(e);
    const flag = flagPoints(e, answer);
    const both = e.nameEnd === "right" && e.flag === answer;
    if (both) correct++;
    total += name + flag;
    return { name, flag, nameRight: e.nameEnd === "right", flagRight: e.flag === answer, both };
  });
  const count = game.countries.length;
  const bonus = done && count ? Math.floor((GAME_BONUS * correct * correct) / count) : 0;
  return { score: total + bonus, rounds, bonus, correct, count };
}

/* ---- the API's check ---- */

// Quicker than this, nobody looked at the map, or at the flags.
export const MIN_PIN_MS = 500;

export function checkPinLog(seedText, packed, elapsedMs) {
  const seed = pinSeedFromText(seedText);
  if (!seed) return { reason: "seed does not read" };
  const game = buildPin(seed);
  const entries = unpackPinLog(packed, game);
  if (!entries) return { reason: "log does not replay on the game" };
  let spent = 0;
  for (const [i, e] of entries.entries()) {
    if (e.names.length && e.names[0].ms < MIN_PIN_MS) return { reason: `round ${i}: named at ${e.names[0].ms} ms` };
    if (e.flag !== NO_FLAG && e.flagMs < MIN_PIN_MS) return { reason: `round ${i}: flag picked at ${e.flagMs} ms` };
    spent += e.nameMs + e.flagMs;
  }
  if (spent > elapsedMs + CLOCK_SLACK_MS) return { reason: `${spent} ms playing in ${elapsedMs} ms` };
  const s = scorePin(game, entries);
  return { score: s.score, correct: s.correct, game };
}
