-- Flags Match: Pinpoint, a new game with its own leaderboard. Paste into
-- the Supabase SQL editor after 001 to 004, and run once. Safe to run
-- again. Deletes nothing.
--
-- A Pinpoint game is a row in flagsmatch_games with mode 'pinpoint', its
-- seed ("MW10-BXK4-M9TR"), its region, difficulty 'M' and its number of
-- countries. As 004 says, a new game only joins the mode check and
-- flagsmatch_board; the boards and submitting follow.

alter table flagsmatch_games drop constraint if exists flagsmatch_games_mode_check;
alter table flagsmatch_games add constraint flagsmatch_games_mode_check
  check (mode in ('solo', 'race', 'turns', 'duel', 'grid', 'peek', 'pinpoint'));

create or replace function flagsmatch_board(p_mode text)
returns text
language sql
immutable
as $$
  select case when p_mode in ('grid', 'peek', 'pinpoint') then p_mode else 'classic' end;
$$;

-- The function changed, so the index built on it is rebuilt.
reindex index flagsmatch_lb_board;

revoke all on function flagsmatch_board(text) from public, anon, authenticated;
grant execute on function flagsmatch_board(text) to service_role;
