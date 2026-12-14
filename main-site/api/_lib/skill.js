// How good this browser is at the game, for online matches: a percentile
// from 0 (lowest) to 1 (best), or null when it has no ranked games.
//
// It comes only from the leaderboard rows of games this client key started
// (flagsmatch_match_skill, migrations/009): its best classic score against
// every name's best. Nothing the browser sends is used, and a name is never
// matched to a key. If the function is not applied yet, or the database
// cannot be reached, the player is simply unrated.

import { rpc } from "./supabase.js";

export async function skillFor(clientKey) {
  try {
    const value = await rpc("flagsmatch_match_skill", { p_client_key: clientKey });
    const n = typeof value === "string" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
  } catch (err) {
    console.warn("skill unavailable:", err.message);
    return null;
  }
}
