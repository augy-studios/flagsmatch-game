// A shared replay, whatever the game: { game, seed, log, mode } read back
// into what each game's replay plays. Pure, so the API checks a replay is
// a real one before it gives it a short link, and the page reads long links
// and short ones the same way.
//
// game is "classic", "grid", "peek" or "pinpoint"; mode is Classic's way
// of playing ("solo", "race", "turns", "duel") and null for the others.

import { seedFromText } from "./seed.js";
import { buildGame } from "./quiz.js";
import { unpackLog } from "./log.js";
import { buildGrid, gridSeedFromText, unpackGridLog } from "./grid.js";
import { buildPeek, peekSeedFromText, unpackPeekLog } from "./peek.js";
import { buildPin, pinSeedFromText, unpackPinLog } from "./pinpoint.js";
import { MODES } from "./rules.js";

export const GAMES = ["classic", "grid", "peek", "pinpoint"];
// Classic's ways of playing, as one letter in a long link.
export const MODE_LETTERS = { solo: "s", race: "r", turns: "t", duel: "d" };
export const CODE_PATTERN = /^[BCDFGHJKLMNPQRSTVWXYZ23456789]{6}$/;

// The record a game's replay plays, or null if anything is off.
export function readReplay({ game, seed, log, mode = null }) {
  if (typeof seed !== "string" || typeof log !== "string") return null;
  if (game === "classic") {
    const s = seedFromText(seed);
    const g = s && buildGame(s);
    const entries = g && unpackLog(log, g);
    if (!entries) return null;
    return { game, seed: s, log, game_: g, entries, mode: MODES.includes(mode) ? mode : "solo" };
  }
  if (game === "grid") {
    const s = gridSeedFromText(seed);
    const grid = s && buildGrid(s);
    const read = grid && unpackGridLog(log, grid);
    return read ? { game, seed: s, log, grid, play: read.play } : null;
  }
  if (game === "peek") {
    const s = peekSeedFromText(seed);
    const g = s && buildPeek(s);
    const entries = g && unpackPeekLog(log, g);
    return entries ? { game, seed: s, log, game_: g, entries } : null;
  }
  if (game === "pinpoint") {
    const s = pinSeedFromText(seed);
    const g = s && buildPin(s);
    const entries = g && unpackPinLog(log, g);
    return entries ? { game, seed: s, log, game_: g, entries } : null;
  }
  return null;
}

// A long link, for when a short one cannot be made (offline, or no
// leaderboard set up). Classic's keep the form they always had.
export function longLink(origin, { game, seed, log, mode }) {
  const params = new URLSearchParams({ watch: log, seed });
  if (game === "classic") params.set("mode", MODE_LETTERS[mode] ?? "s");
  else params.set("game", game);
  return `${origin}/?${params}`;
}

// The same, back from a page address's parameters. null when the address
// is not a replay link.
export function fromLongLink(params) {
  if (!params.has("watch")) return null;
  const game = params.get("game") ?? "classic";
  const mode = Object.keys(MODE_LETTERS).find((m) => MODE_LETTERS[m] === params.get("mode")) ?? null;
  return { game, seed: params.get("seed") ?? "", log: params.get("watch") ?? "", mode };
}
