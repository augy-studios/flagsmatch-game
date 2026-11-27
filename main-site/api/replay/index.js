// GET /api/replay?code=K7QM2X -> { game, seed, log, mode, verified }
// What a short link stands for. verified is null, or { score, correct,
// name } for a ranked game's replay: the score the server worked out when
// it was played, and the name it went on the leaderboard under, if any.
// Cached briefly at the edge, since the name can arrive later.

import { endpoint, HttpError } from "../_lib/http.js";
import { rest } from "../_lib/supabase.js";
import { CODE_PATTERN } from "../../js/replays.js";

export default endpoint("GET", async ({ req, res }) => {
  const code = String(req.query?.code ?? "").toUpperCase();
  if (!CODE_PATTERN.test(code)) throw new HttpError(400, "bad_code");
  const [row] = (await rest(`flagsmatch_replays?code=eq.${code}&select=game,seed,log,mode,game_id,score,correct`)) ?? [];
  if (!row) throw new HttpError(404, "not_found", "There is no replay at that link.");
  let verified = null;
  if (row.game_id && row.score != null) {
    const [entry] = (await rest(`flagsmatch_leaderboard?game_id=eq.${row.game_id}&select=name`)) ?? [];
    verified = { score: row.score, correct: row.correct, name: entry?.name ?? null };
  }
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=3600");
  return { game: row.game, seed: row.seed, log: row.log, mode: row.mode, verified };
});
