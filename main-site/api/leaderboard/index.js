// GET /api/leaderboard?board=best|total|grid_best|grid_total|peek_best|peek_total|pinpoint_best|pinpoint_total
//   best  (default) -> { board, entries: [{ rank, name, score, correct, count, region, difficulty, mode }] }
//   total           -> { board, entries: [{ rank, name, total, games }] }
//   grid_best       -> { board, entries: [{ rank, name, score, correct, count }] }
//   grid_total      -> as total, for Flag Grid
//   peek_best       -> as best, for Flag Peek (region and count included)
//   peek_total      -> as total, for Flag Peek
//   pinpoint_best, pinpoint_total -> the same, for Pinpoint
// Public, no login, one row per name, cached briefly at the edge.

import { endpoint, HttpError } from "../_lib/http.js";
import { rest } from "../_lib/supabase.js";

const LIMIT = 100;

// A board's best and total rows, from 004's views. "best" and "total" are
// the classic game's, as they always were.
const best = (board) => ({
  query: `flagsmatch_board_best?board=eq.${board}&select=name,score,correct,flag_count,region,difficulty,mode&order=score.desc,created_at.asc&limit=${LIMIT}`,
  row: (r) => ({
    name: r.name,
    score: r.score,
    correct: r.correct,
    count: r.flag_count,
    region: r.region,
    difficulty: r.difficulty,
    mode: r.mode,
  }),
});
const total = (board) => ({
  query: `flagsmatch_board_total?board=eq.${board}&select=name,total,games&order=total.desc,games.asc,last_at.asc&limit=${LIMIT}`,
  // bigint sums arrive as numbers well within range for this game.
  row: (r) => ({ name: r.name, total: Number(r.total), games: r.games }),
});

const BOARDS = {
  best: best("classic"),
  total: total("classic"),
  grid_best: best("grid"),
  grid_total: total("grid"),
  peek_best: best("peek"),
  peek_total: total("peek"),
  pinpoint_best: best("pinpoint"),
  pinpoint_total: total("pinpoint"),
};

export default endpoint("GET", async ({ req, res }) => {
  const board = req.query?.board ?? "best";
  const spec = BOARDS[board];
  if (!spec) throw new HttpError(400, "bad_board", `board is one of ${Object.keys(BOARDS).join(", ")}.`);

  const rows = await rest(spec.query);
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60");
  return { board, entries: (rows ?? []).map((r, i) => ({ rank: i + 1, ...spec.row(r) })) };
});
