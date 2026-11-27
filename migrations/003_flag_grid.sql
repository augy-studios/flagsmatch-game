-- Flags Match: Flag Grid, a new game with its own leaderboard. Paste into
-- the Supabase SQL editor after 001 and 002, and run once. Safe to run
-- again. Deletes nothing.
--
-- A grid's start ticket is a row in flagsmatch_games like any other game,
-- with mode 'grid', its seed ("FG-BXK4-M9TR"), region 'W', difficulty 'G'
-- and flag_count 9. Its leaderboard rows sit in flagsmatch_leaderboard
-- with mode 'grid', and every board, rank and total below keeps the two
-- games apart: a grid never counts towards the classic boards, nor a
-- classic game towards the grid's.

alter table flagsmatch_games drop constraint if exists flagsmatch_games_mode_check;
alter table flagsmatch_games add constraint flagsmatch_games_mode_check
  check (mode in ('solo', 'race', 'turns', 'duel', 'grid'));

-- The classic boards, as in 001, now without grids.
create or replace view flagsmatch_leaderboard_best
with (security_invoker = true) as
select distinct on (lower(name)) name, score, correct, flag_count, region, difficulty, mode, created_at
from flagsmatch_leaderboard
where mode <> 'grid'
order by lower(name), score desc, created_at asc;

create or replace view flagsmatch_leaderboard_total
with (security_invoker = true) as
select
  (array_agg(name order by created_at desc))[1] as name,
  sum(score)::bigint as total,
  count(*)::int as games,
  max(created_at) as last_at
from flagsmatch_leaderboard
where mode <> 'grid'
group by lower(name);

-- Flag Grid's boards, the same shape.
create or replace view flagsmatch_grid_best
with (security_invoker = true) as
select distinct on (lower(name)) name, score, correct, flag_count, created_at
from flagsmatch_leaderboard
where mode = 'grid'
order by lower(name), score desc, created_at asc;

create or replace view flagsmatch_grid_total
with (security_invoker = true) as
select
  (array_agg(name order by created_at desc))[1] as name,
  sum(score)::bigint as total,
  count(*)::int as games,
  max(created_at) as last_at
from flagsmatch_leaderboard
where mode = 'grid'
group by lower(name);

-- As in 001, with the best, the total and both ranks taken within the
-- game's own board, and the overlap check too: a classic game and a grid
-- open side by side under one name are not the cheat it looks for.
create or replace function flagsmatch_submit(p_game_id uuid, p_client_key text, p_name text)
returns table (status text, best_score int, rank bigint, total bigint, games int, total_rank bigint)
language plpgsql
volatile
as $$
#variable_conflict use_column
declare
  v_game flagsmatch_games%rowtype;
  v_room uuid;
  v_grid boolean;
  v_best int;
  v_best_at timestamptz;
  v_total bigint;
  v_games int;
  v_rank bigint;
  v_total_rank bigint;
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
  v_grid := v_game.mode = 'grid';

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
      and (l.mode = 'grid') = v_grid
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
  where lower(l.name) = lower(p_name) and (l.mode = 'grid') = v_grid
  order by l.score desc, l.created_at asc
  limit 1;

  select sum(l.score)::bigint, count(*)::int into v_total, v_games
  from flagsmatch_leaderboard l
  where lower(l.name) = lower(p_name) and (l.mode = 'grid') = v_grid;

  if v_grid then
    select count(*) + 1 into v_rank
    from flagsmatch_grid_best b
    where b.score > v_best or (b.score = v_best and b.created_at < v_best_at);

    select count(*) + 1 into v_total_rank
    from flagsmatch_grid_total t
    where lower(t.name) <> lower(p_name)
      and (t.total > v_total or (t.total = v_total and t.games <= v_games));
  else
    select count(*) + 1 into v_rank
    from flagsmatch_leaderboard_best b
    where b.score > v_best or (b.score = v_best and b.created_at < v_best_at);

    select count(*) + 1 into v_total_rank
    from flagsmatch_leaderboard_total t
    where lower(t.name) <> lower(p_name)
      and (t.total > v_total or (t.total = v_total and t.games <= v_games));
  end if;

  return query select 'ok'::text, v_best, v_rank, v_total, v_games, v_total_rank;
end;
$$;

revoke all on function flagsmatch_submit(uuid, text, text) from public, anon, authenticated;
grant execute on function flagsmatch_submit(uuid, text, text) to service_role;
