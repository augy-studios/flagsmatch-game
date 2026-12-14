#!/usr/bin/env node
// Tests the live chat helpers: the word filter, the host's rate limit and
// relay decisions, and the kick ban list. No DOM, nothing to install.
//
// Run: node scripts/test-chat.mjs

import { cleanChat, makeRateLimit, CHAT_MAX, chatEnabled } from "../main-site/js/chat-core.js";
import { makeChatRelay, makeBanList, parseBannedPids, BANNED_PIDS_CAP } from "../main-site/js/chat-relay.js";
import { validPlayerId } from "../main-site/js/player-id.js";

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}

// cleanChat
check("plain text kept", cleanChat("hello there") === "hello there");
check("whitespace collapsed", cleanChat("  lots   of\nspace  ") === "lots of space");
check("empty dropped", cleanChat("   ") === null);
check("non string dropped", cleanChat(42) === null && cleanChat(null) === null);
check("capped", [...cleanChat("x".repeat(500))].length === CHAT_MAX);
check("bad word masked", !/fuck/i.test(cleanChat("what the fuck")));
check("harmless words kept", cleanChat("classic assessment") === "classic assessment");
check("link replaced", !/evil/.test(cleanChat("visit www.evil.com now")));
check("emoji kept", cleanChat("😂") === "😂");
check("chat on by default without storage", chatEnabled() === true);

// rate limit: 3 per 5 seconds per sender
const rl = makeRateLimit();
check("rate limit allows 3", [0, 1, 2].every((i) => rl.allow("a", 1000 + i)));
check("rate limit refuses 4th", rl.allow("a", 1003) === false);
check("rate limit is per sender", rl.allow("b", 1003) === true);
check("rate limit recovers", rl.allow("a", 7000) === true);

// relay decisions
const relay = makeChatRelay();
check("relay sends cleaned text", JSON.stringify(relay.accept("p1", "  hi  ", 0)) === '{"kind":"send","text":"hi"}');
check("relay drops non strings", relay.accept("p1", { text: "x" }, 0).kind === "drop");
check("relay drops empty", relay.accept("p1", "   ", 0).kind === "drop");
relay.accept("p1", "two", 1);
relay.accept("p1", "three", 2);
check("relay slows the 4th", relay.accept("p1", "four", 3).kind === "slow");
check("other sender unaffected", relay.accept("p2", "hello", 3).kind === "send");
check("dropped text does not use the allowance", relay.accept("p3", "   ", 0).kind === "drop" && relay.accept("p3", "a", 0).kind === "send");
relay.forget("p1");
check("forget resets", relay.accept("p1", "again", 4).kind === "send");

// ban list
const bans = makeBanList();
check("nobody banned at first", !bans.has("peerA", "idA"));
bans.ban("peerA", "idA");
check("banned peer", bans.has("peerA", undefined));
check("banned id on a new peer", bans.has("peerB", "idA"));
check("others unaffected", !bans.has("peerB", "idB"));

// hidden player id (js/player-id.js)
let loads = 0;
async function freshPlayerId(store) {
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
  };
  return import(`../main-site/js/player-id.js?load=${loads++}`);
}
const PID = "11111111-2222-4333-8444-555555555555";
const PID2 = "99999999-2222-4333-8444-555555555555";
{
  const store = {};
  const a = await freshPlayerId(store);
  const first = a.getPlayerId();
  check("player id is valid", a.validPlayerId(first) === first);
  check("player id stable across calls", a.getPlayerId() === first);
  check("player id stored under its own key only", store["uwugames.playerId"] === first && Object.keys(store).length === 1);
  check("player id stable across reloads", (await freshPlayerId(store)).getPlayerId() === first);
  const junk = { "uwugames.playerId": "no spaces allowed!" };
  const fresh = (await freshPlayerId(junk)).getPlayerId();
  check("junk stored id replaced", fresh !== "no spaces allowed!" && junk["uwugames.playerId"] === fresh && validPlayerId(fresh) === fresh);
}
check("valid id accepted", validPlayerId(PID) === PID);
check("non-strings rejected", [null, undefined, 5, {}, [], true].every((v) => validPlayerId(v) === null));
check("too short rejected", validPlayerId("abc1234") === null);
check("too long rejected", validPlayerId("a".repeat(65)) === null && validPlayerId("a".repeat(64)) === "a".repeat(64));
check("bad chars rejected", ["abcdefg ", "ab cd1234", "abcd1234!", "abcd_1234", "abcd1234\n"].every((v) => validPlayerId(v) === null));

// a banned pid is refused on a new peer id and a new tab id; bans survive a host reload
{
  const a = makeBanList();
  a.ban("peerA", "tabA", PID);
  check("same pid, new peer and tab refused", a.has("peerB", "tabB", PID));
  check("other pid allowed", !a.has("peerB", "tabB", PID2));
  check("junk pid does not match", !a.has("peerB", "tabB", "x") && !a.has("peerB", "tabB", undefined));
  a.ban("peerC", "tabC", "not valid!");
  check("invalid pid never stored", a.pids.size === 1);
  const saved = a.savePids();
  check("saved list is a JSON array", JSON.stringify(JSON.parse(saved)) === JSON.stringify([PID]));
  const b = makeBanList(); // the reload: same code, new list
  check("a fresh list knows nothing", !b.has("p", "t", PID));
  b.restorePids(saved);
  check("ban survives a reload", b.has("p2", "t2", PID));
  b.restorePids("not json");
  b.restorePids('{"a":1}');
  b.restorePids('["bad id", 5, "' + PID2 + '"]');
  check("damaged saves ignored, good ids kept", b.pids.size === 2 && b.has("x", "y", PID2));
  check("parseBannedPids tolerates null", parseBannedPids(null).length === 0);
  const big = makeBanList();
  const idFor = (i) => "abcdefgh-" + String(i).padStart(4, "0");
  for (let i = 0; i < BANNED_PIDS_CAP + 5; i++) big.ban("p" + i, "t" + i, idFor(i));
  check("pid bans capped", big.pids.size === BANNED_PIDS_CAP && big.has("q", "r", idFor(BANNED_PIDS_CAP + 4)) && !big.has("q", "r", idFor(0)));
}

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("chat: all checks passed");
