-- Flags Match: the skill an online match is made around. Paste into the
-- Supabase SQL editor after 001 to 008, and run once. Safe to run again.
-- Deletes nothing.
--
-- Called by api/_lib/skill.js, with the service role key, once when a search
-- starts. Returns where this browser's best classic score (Race, Take turns,
-- Head to head and Solo, the board "best" ranks on) sits among every name's
-- best on that board: 0 is the lowest, 1 the highest, ties counting half. A
-- browser is tied to the leaderboard only through the start ticket of each
-- game it submitted (flagsmatch_games.client_key). Null when this browser has
-- nothing on the board, and 0.5 when it is the only one there.

create or replace function flagsmatch_match_skill(p_client_key text)
returns real
language sql
stable
as $$
  with mine as (
    select max(l.score) as best, coalesce(array_agg(distinct lower(l.name)), '{}'::text[]) as names
    from flagsmatch_leaderboard l
    join flagsmatch_games g on g.id = l.game_id
    where g.client_key = p_client_key and flagsmatch_board(l.mode) = 'classic'
  ),
  others as (
    select b.score
    from flagsmatch_board_best b, mine m
    where b.board = 'classic' and lower(b.name) <> all (m.names)
  )
  select case
    when m.best is null then null
    when count(o.score) = 0 then 0.5
    else (
      (count(*) filter (where o.score < m.best)) + 0.5 * (count(*) filter (where o.score = m.best))
    )::real / count(o.score)
  end
  from mine m
  left join others o on true
  group by m.best;
$$;

revoke all on function flagsmatch_match_skill(text) from public, anon, authenticated;
grant execute on function flagsmatch_match_skill(text) to service_role;
