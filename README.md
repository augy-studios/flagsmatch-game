# Flags Match

Name the country from its flag, fill a Flag Grid (nine cells, each
wanting a flag that fits its row and its column), name a flag in Flag
Peek while it shows itself a patch at a time, or play Pinpoint: the map
points at a country, you name it and find its flag by what is on it. Browse every flag and its
traits on the Learn page. In the classic game, pick a region, a difficulty
and how many flags, play alone or with others on the same network, watch the whole game
back as an instant replay, and share it as a link. Every game has a seed that
can be copied and played again, and games on a seed the server picked can go
on a leaderboard.

Live at <https://flagsmatch.uwuapps.org>. A PWA: once opened, it plays
offline, every flag included.

## What runs where

| Part | Runs on |
| --- | --- |
| `main-site/`, the PWA and its leaderboard API (`main-site/api/`) | Vercel, root directory `main-site` |
| Database, `flagsmatch_*` tables | The shared uwuapps Supabase project |
| Games with others | Browser to browser over WebRTC. PeerJS's public broker introduces the devices; nothing of ours is in between |

There is nothing on the VPS.

## Layout

```text
README.md
migrations/      SQL to run in the Supabase SQL editor, in number order
scripts/         pre-deploy checks, tests, and the data vendoring script
main-site/       the site Vercel deploys, including api/
docs/            the specs this is built to
```

The files in `docs/` (`uwuapps-*.md`, `update-bar-spec.md`,
`STUN-p2p-spec.md` and `CFTURN-p2p-spec.md`) are the specs this is built to.
`main-site/README.md` covers the app itself.

## First setup

1. Run every file in `migrations/`, in number order, in the Supabase SQL
   editor of the shared uwuapps project. Each is safe to run again. **Never
   edit one that has been run**; a change is a new numbered file.
2. On the Vercel project (root directory `main-site`), set the variables in
   `main-site/.env.example`: `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`, and
   for the relay `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN` (best as team-level
   shared variables linked to the project). The TURN key is created in the
   Cloudflare dashboard under **Realtime > TURN Server**.
3. Add the rate limit that guards the relay's cost. In the Vercel project,
   **Firewall > Configure > New rule**: if Request Path equals `/api/turn`,
   then Rate Limit, keyed by IP, **30 requests per 60 seconds**, action Deny
   (429).
4. Add the domain `flagsmatch.uwuapps.org` to the Vercel project.
5. Deploy.

Without the Supabase variables the site still works in full; the API answers
`not_configured` and every game says it is not scored. Without the TURN
variables `/api/turn` answers 503 and games with others are STUN only, as
before.

### The relay: cost and the emergency stop

Per `docs/CFTURN-p2p-spec.md`. Only a guest whose direct route failed uses the
Cloudflare relay. Cloudflare bills data it sends to clients: the first
1,000 GB a month is free, then $0.05 per GB, roughly 80 MB per relayed
guest-hour here. Watch it in the Realtime section of the Cloudflare
dashboard. When usage looks wrong, fastest first:

1. **Delete or regenerate the TURN key** under **Realtime > TURN Server**.
   Immediate; games fall back to STUN only. To turn the relay back on, create
   a new key, update `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN`, and redeploy.
2. **Set `TURN_DISABLED`** (any value) in Vercel and redeploy. Keeps the key.
   Remove it and redeploy to turn the relay back on.

Credentials already handed out last four hours unless the key is deleted.

## Online matches

"Find a match" pairs a player with strangers who are searching too, then plays over the usual peer-to-peer pairing (STUN, then the Cloudflare relay).

- The searcher picks the match size (2 to 8; Head to head is always 2). Only players who picked the same size are matched.
- `POST /api/match` (`api/match.js`, client `js/matchmaking.js`) polls a queue shared by every uwugames app, `uwugames_matchmaking`. Players are matched by skill first: a window of 0.1 around each player's percentile that widens until, after 30 seconds, anyone matches.
- Skill comes from `api/_lib/skill.js`, computed on the server from this browser's own ranked games: its best classic score (Race, Take turns, Head to head, Solo) against every name's best, joined through the start tickets' `client_key`. No ranked games means unrated, treated as 0.5. If the function is not applied, everyone is unrated and matching still works.
- The longest-waiting player hosts and their options apply. The host starts once everyone is in, or after 30 seconds with at least two players. Guests retry a host that is not registered yet for about 20 seconds. Games are ranked as usual.
- Migrations: `migrations/008_uwugames_matchmaking.sql` (shared, same in every repo) and `migrations/009_flagsmatch_match_skill.sql` (`flagsmatch_match_skill`). Apply both in the Supabase SQL editor.
- Manual step: add a Vercel Firewall rule for `/api/match`, keyed by IP, 120 requests per 60 seconds, action Deny.
- A reload during a match reopens it as an ordinary party (`js/resume.js`, kept in the tab's sessionStorage for 15 minutes until the player leaves): the host hosts the same code again with the same options and starts by hand, with no search and no auto start; a guest rejoins the same code (retrying for about 20 seconds while the host may be reloading too) and gets its seat and its start ticket back. A reload in the middle of a game lands in the lobby.

## Live chat

Every game with others (a hosted or joined party, and online matches) has chat in the lobby and during play.

- Peer to peer only: messages travel over the game's own connection, relayed by the host. They are never sent to or stored on a server, and are gone when the game ends.
- Free text up to 140 characters, run through the GFTV word filter (the same lists as links.gftv.asia), plus one-tap quick reactions. Links are replaced with "[link]".
- The host is the only one that cleans, rate limits (3 messages per 5 seconds per player) and relays, using its own record of each player's name. A guest that sends too fast sees "Slow down a little."
- Mute a player (on this device, for the session), turn chat off in Settings or from the panel ("Turn chat off", saved on this device and shared by the uwugames games; the host still relays for others), and the host can remove a player with the Remove button in the player list. A removed player cannot rejoin that session, even after a reload. Removals also use a hidden random per-browser id, so a reload or a new tab doesn't get round them; the id isn't the leaderboard key and never leaves the game connection.
- `js/chat-core.js` is the same file in every uwugames game; `js/chat-relay.js` is the host's relay and ban list; `js/chat.js` is the panel. `node scripts/test-chat.mjs` tests the filter, rate limit, relay and ban list.

## Before every deploy

1. Bump `VERSION` in `main-site/sw.js`. Without it, returning visitors keep
   the previous build and never see the update bar.
2. Run the checks, from the repo root, with Node 20 or later and nothing to
   install:

```text
node scripts/check-sw.mjs          # the worker only activates when asked
node scripts/check-precache.mjs    # everything the app loads, every flag, works offline
node scripts/check-theme.mjs       # pre-paint script matches js/theme.js
node scripts/test-quiz.mjs         # seeds, games, typed answers, logs, scoring
node scripts/test-verify.mjs       # the API's check on a finished game, without a database
node scripts/test-grid.mjs         # Flag Grid: traits, grids, logs, scoring, the API's check
node scripts/test-peek.mjs         # Flag Peek: seeds, games, logs, scoring, the API's check
node scripts/test-pinpoint.mjs     # Pinpoint: the map data, seeds, games, logs, scoring, the API's check
node scripts/test-replays.mjs      # shared replays: every game reads back, long links, short link codes
```

**If you change `js/countries.js`, `js/rules.js`, `js/seed.js`, `js/quiz.js`,
`js/log.js`, `js/score.js`, `js/grid.js`, `js/traits.js`, `js/peek.js` or
`js/pinpoint.js`,** seeds and replay links from before the change
may play a different game, and games played on the old build stop verifying:
the API rebuilds every game with the code it has now. Deploy such changes
when a few failed submissions from open tabs are acceptable.

## The data

`node scripts/vendor-flags.mjs` rebuilds `main-site/js/countries.js` from
[mledoze/countries](https://github.com/mledoze/countries) (ODbL 1.0) and
downloads every flag into `main-site/flags/` from
[flagcdn.com](https://flagcdn.com). It is run by hand, not on deploy; read
its header first, since the order of the list is part of every seed. The
original game fetched both live from restcountries.com, whose v3.1 API has
since been retired, which is what broke it.

`main-site/js/traits.js` is each flag's colours (named from Expert's pie
data, plus the colour of a clear symbol the pie misses, such as Argentina's
sun) and marks (stars, stripes, crosses and so on, checked by hand; a
Union Jack in a canton is not a cross), for Flag Grid, Pinpoint's filters
and Learn. Its header says what each mark means.

`node scripts/vendor-map.mjs` builds `main-site/js/mapdata.js`, Pinpoint's
map: Natural Earth's 1:50m countries (public domain, by way of world-atlas,
ISC) on one Mercator plane, with a dot for each of the 36 countries too
small to see. Its header says what it needs.

`node scripts/vendor-colors.mjs` measures each flag in `main-site/flags/`
into `main-site/js/colors.js`, the colours and shares Expert's pie charts
draw. Rerun it whenever a flag changes; its header says what it needs.
