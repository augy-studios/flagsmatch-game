// Remembering an online match for the life of a tab, so a reload can reopen
// it as an ordinary party. Pure: multiplayer.js does the sessionStorage.
//
// Host: reopens under the same code with the same settings, in the lobby.
// Guest: rejoins the same code. Nothing here searches for a new match.

import { isValidCode, normaliseCode } from "./net.js";
import { MP_MODES, regionById, difficultyById, maxCount } from "./rules.js";

export const MATCH_KEY = "flagsmatch.onlineMatch";
export const RESUME_MAX_MS = 15 * 60 * 1000;

// What to store when a match forms. `plan` and `format` are the host's own.
export function matchRecord(info, { plan = null, format = null } = {}) {
  const rec = {
    role: info.role === "host" ? "host" : "guest",
    code: info.code,
    size: info.size,
    players: info.players,
    settings: info.settings,
    at: info.at,
  };
  if (rec.role === "host") {
    rec.format = format;
    rec.plan = plan;
  }
  return rec;
}

// The stored text back into a record, or null when it is missing, damaged,
// from a different shape of match, or older than 15 minutes.
export function parseMatch(raw, now = Date.now()) {
  let r;
  try {
    r = JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  if (r.role !== "host" && r.role !== "guest") return null;
  if (typeof r.code !== "string" || !isValidCode(r.code) || normaliseCode(r.code) !== r.code) return null;
  if (!Number.isInteger(r.size) || r.size < 2 || r.size > 8) return null;
  if (!Number.isFinite(r.at) || r.at > now + 60000 || now - r.at > RESUME_MAX_MS) return null;
  if (!Array.isArray(r.players) || r.players.length > 16) return null;
  const players = r.players.map((p) => ({ name: String(p?.name ?? "").slice(0, 40), host: p?.host === true }));
  const settings = r.settings && typeof r.settings === "object" && !Array.isArray(r.settings) ? r.settings : {};
  const out = { role: r.role, code: r.code, size: r.size, players, settings, at: r.at };

  if (r.role === "host") {
    const plan = r.plan;
    if (!MP_MODES.includes(r.format) || !plan || typeof plan !== "object") return null;
    if (regionById(plan.region) === null || difficultyById(plan.difficulty) === null) return null;
    if (!Number.isInteger(plan.count) || plan.count < 1 || plan.count > maxCount(plan.region)) return null;
    if (plan.seed !== null && (typeof plan.seed !== "string" || plan.seed.length > 24)) return null;
    out.format = r.format;
    out.plan = { region: plan.region, difficulty: plan.difficulty, count: plan.count, seed: plan.seed };
  }
  return out;
}
