-- Flags Match: Flag Peek, a new game with its own leaderboard, and boards
-- that any later game joins with one line. Paste into the Supabase SQL
-- editor after 001 to 003, and run once. Safe to run again. Deletes
-- nothing.
--
-- A Peek game is a row in flagsmatch_games with mode 'peek', its seed
-- ("PW10-BXK4-M9TR"), its region, difficulty 'P' and its flag count.
--
-- Which board a game counts on is flagsmatch_board(mode): every classic
-- way to play is 'classic', and each other game is its own. The views
-- below rank within a board, and so does submitting. A new game adds its
-- mode to the check and to flagsmatch_board, and nothing else.

alter table flagsmatch_games drop constraint if exists flagsmatch_games_mode_check;
alter table flagsmatch_games add constraint flagsmatch_games_mode_check
  check (mode in ('solo', 'race', 'turns', 'duel', 'grid', 'peek'));

create or replace function flagsmatch_board(p_mode text)
returns text
language sql
immutable
as $$
  select case when p_mode in ('grid', 'peek') then p_mode else 'classic' end;
$$;

create index if not exists flagsmatch_lb_board on flagsmatch_leaderboard (flagsmatch_board(mode), lower(name), score desc);

-- Each name's best game on each board, and every game added up.
create or replace view flagsmatch_board_best
with (security_invoker = true) as
select distinct on (flagsmatch_board(mode), lower(name))
  flagsmatch_board(mode) as board, name, score, correct, flag_count, region, difficulty, mode, created_at
from flagsmatch_leaderboard
order by flagsmatch_board(mode), lower(name), score desc, created_at asc;

create or replace view flagsmatch_board_total
with (security_invoker = true) as
select
  flagsmatch_board(mode) as board,
  (array_agg(name order by created_at desc))[1] as name,
  sum(score)::bigint as total,
  count(*)::int as games,
  max(created_at) as last_at
from flagsmatch_leaderboard
group by flagsmatch_board(mode), lower(name);

-- The named views from 001 and 003, now on the boards above, for anything
-- still reading them.
create or replace view flagsmatch_leaderboard_best
with (security_invoker = true) as
select name, score, correct, flag_count, region, difficulty, mode, created_at
from flagsmatch_board_best where board = 'classic';

create or replace view flagsmatch_leaderboard_total
with (security_invoker = true) as
select name, total, games, last_at from flagsmatch_board_total where board = 'classic';

create or replace view flagsmatch_grid_best
with (security_invoker = true) as
select name, score, correct, flag_count, created_at from flagsmatch_board_best where board = 'grid';

create or replace view flagsmatch_grid_total
with (security_invoker = true) as
select name, total, games, last_at from flagsmatch_board_total where board = 'grid';

-- As in 003, with the board worked out from the mode.
create or replace function flagsmatch_submit(p_game_id uuid, p_client_key text, p_name text)
returns table (status text, best_score int, rank bigint, total bigint, games int, total_rank bigint)
language plpgsql
volatile
as $$
#variable_conflict use_column
declare
  v_game flagsmatch_games%rowtype;
  v_room uuid;
  v_board text;
  v_best int;
  v_best_at timestamptz;
  v_total bigint;
  v_games int;
begin
  select * into v_game from flagsmatch_games g where g.id = p_game_id for update;

  if not found then
    return query select 'not_found'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;
  if v_game.client_key <> p_client_key then
    return query select 'not_yours'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;
  if v_game.created_at < now() - interval '6 hours' then
    return query select 'expired'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;
  if v_game.log is null then
    return query select 'unfinished'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;
  if not v_game.server_seed then
    return query select 'pasted_seed'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;
  if v_game.submitted then
    return query select 'already_submitted'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;

  v_room := coalesce(v_game.room_id, v_game.id);
  v_board := flagsmatch_board(v_game.mode);

  perform pg_advisory_xact_lock(hashtext('flagsmatch_submit:' || lower(p_name)));

  if exists (
    select 1 from flagsmatch_leaderboard l
    where l.room = v_room and lower(l.name) = lower(p_name)
  ) then
    return query select 'same_name'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;

  if exists (
    select 1
    from flagsmatch_leaderboard l
    join flagsmatch_games g on g.id = l.game_id
    where lower(l.name) = lower(p_name)
      and l.room <> v_room
      and flagsmatch_board(l.mode) = v_board
      and g.created_at < v_game.finished_at
      and g.finished_at > v_game.created_at
  ) then
    return query select 'overlap'::text, null::int, null::bigint, null::bigint, null::int, null::bigint;
    return;
  end if;

  update flagsmatch_games g set submitted = true where g.id = p_game_id;
  insert into flagsmatch_leaderboard (name, score, correct, flag_count, region, difficulty, mode, game_id, room)
  values (p_name, v_game.score, v_game.correct, v_game.flag_count, v_game.region, v_game.difficulty, v_game.mode, p_game_id, v_room);

  select l.score, l.created_at into v_best, v_best_at
  from flagsmatch_leaderboard l
  where lower(l.name) = lower(p_name) and flagsmatch_board(l.mode) = v_board
  order by l.score desc, l.created_at asc
  limit 1;

  select sum(l.score)::bigint, count(*)::int into v_total, v_games
  from flagsmatch_leaderboard l
  where lower(l.name) = lower(p_name) and flagsmatch_board(l.mode) = v_board;

  return query
  select
    'ok'::text,
    v_best,
    (
      select count(*) + 1
      from flagsmatch_board_best b
      where b.board = v_board and (b.score > v_best or (b.score = v_best and b.created_at < v_best_at))
    ),
    v_total,
    v_games,
    (
      select count(*) + 1
      from flagsmatch_board_total t
      where t.board = v_board
        and lower(t.name) <> lower(p_name)
        and (t.total > v_total or (t.total = v_total and t.games <= v_games))
    );
end;
$$;

revoke all on function flagsmatch_submit(uuid, text, text) from public, anon, authenticated;
grant execute on function flagsmatch_submit(uuid, text, text) to service_role;
revoke all on function flagsmatch_board(text) from public, anon, authenticated;
grant execute on function flagsmatch_board(text) to service_role;
