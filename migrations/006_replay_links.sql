-- Flags Match: short links for shared replays, /r/K7QM2X, for every game.
-- Paste into the Supabase SQL editor after 001 to 005, and run once. Safe
-- to run again. Deletes nothing.
--
-- A replay is its seed and its log, which rebuild the whole game; the API
-- checks they do before storing them. The same replay shared twice gets
-- the same code. Nothing here is scored: a shared replay shows no points.

create table if not exists flagsmatch_replays (
  code text primary key check (code ~ '^[BCDFGHJKLMNPQRSTVWXYZ23456789]{6}$'),
  game text not null check (game in ('classic', 'grid', 'peek', 'pinpoint')),
  seed text not null,
  log text not null check (length(log) <= 16000),
  mode text,                         -- Classic's way of playing, else null
  created_at timestamptz not null default now()
);

create unique index if not exists flagsmatch_replays_same
  on flagsmatch_replays (game, md5(seed || '|' || log || '|' || coalesce(mode, '')));

alter table flagsmatch_replays enable row level security;

-- The code for this replay: the one it already has, or p_code if that is
-- free. null when p_code is taken by another replay, so the API tries a
-- new one.
create or replace function flagsmatch_share_replay(p_code text, p_game text, p_seed text, p_log text, p_mode text)
returns text
language plpgsql
volatile
as $$
declare
  v_code text;
begin
  select r.code into v_code from flagsmatch_replays r
  where r.game = p_game and md5(r.seed || '|' || r.log || '|' || coalesce(r.mode, '')) = md5(p_seed || '|' || p_log || '|' || coalesce(p_mode, ''));
  if found then
    return v_code;
  end if;
  insert into flagsmatch_replays (code, game, seed, log, mode)
  values (p_code, p_game, p_seed, p_log, p_mode)
  on conflict do nothing
  returning code into v_code;
  return v_code;
end;
$$;

revoke all on function flagsmatch_share_replay(text, text, text, text, text) from public, anon, authenticated;
grant execute on function flagsmatch_share_replay(text, text, text, text, text) to service_role;
