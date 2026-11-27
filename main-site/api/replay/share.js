// POST /api/replay/share  { game, seed, log, mode?, game_id? } -> { code, verified }
// A short link for a replay: /r/<code>. The replay must rebuild a real game
// from its seed (js/replays.js); it is not scored, so anything that plays
// back can be shared, a game started offline included. The same replay
// always gets the same code.
//
// With game_id, a ranked game's own: if that game finished with exactly
// this seed and log, on a seed the server picked, the link carries the
// score the server worked out then, and viewers see it.

import { endpoint, HttpError, limit, gameId } from "../_lib/http.js";
import { rest, rpc } from "../_lib/supabase.js";
import { readReplay, GAMES } from "../../js/replays.js";
import { MODES } from "../../js/rules.js";
import { randomBody } from "../../js/seed.js";

const TRIES = 5;

// The way of playing a games row says, for the replay's game.
const sameGame = (row, game, mode) => (game === "classic" ? row.mode === mode : row.mode === game);

// Ties the link to its ranked game when the replay is that game exactly.
// Never fails the share: a replay that does not match is shared unverified.
async function verify(code, game, mode, body) {
  if (body.game_id == null) return false;
  let id;
  try {
    id = gameId(body.game_id);
  } catch {
    return false;
  }
  const [row] = (await rest(`flagsmatch_games?id=eq.${id}&select=mode,seed,log,score,correct,server_seed`)) ?? [];
  if (!row || !row.server_seed || row.log !== body.log || row.seed !== body.seed || !sameGame(row, game, mode)) return false;
  await rest(`flagsmatch_replays?code=eq.${code}&game_id=is.null`, {
    method: "PATCH",
    body: { game_id: id, score: row.score, correct: row.correct },
  });
  return true;
}

export default endpoint("POST", async ({ req, body }) => {
  const game = body.game;
  if (!GAMES.includes(game)) throw new HttpError(400, "bad_game");
  const mode = game === "classic" ? (MODES.includes(body.mode) ? body.mode : "solo") : null;
  if (!readReplay({ game, seed: body.seed, log: body.log, mode })) throw new HttpError(400, "bad_replay", "That replay does not play back.");

  await limit(req, "share", 600, 30);

  for (let i = 0; i < TRIES; i++) {
    const code = await rpc("flagsmatch_share_replay", {
      p_code: randomBody().slice(0, 6),
      p_game: game,
      p_seed: body.seed,
      p_log: body.log,
      p_mode: mode,
    });
    if (typeof code === "string" && code) return { code, verified: await verify(code, game, mode, body) };
  }
  throw new HttpError(500, "server", "Could not make a link. Try again.");
});
