-- Flags Match: a shared replay of a ranked game shows its checked score.
-- Paste into the Supabase SQL editor after 001 to 006, and run once. Safe
-- to run again. Deletes nothing.
--
-- When a replay is shared from a game that started with a ticket on a
-- server-picked seed, and its seed and log are exactly what that game
-- finished with, the API records the game and the score the server worked
-- out for it then. The score is kept here, not looked up, since games
-- nobody submits are pruned after two days; the leaderboard name, if the
-- game was added later, is looked up from flagsmatch_leaderboard.

alter table flagsmatch_replays add column if not exists game_id uuid;
alter table flagsmatch_replays add column if not exists score int check (score >= 0);
alter table flagsmatch_replays add column if not exists correct int check (correct >= 0);
