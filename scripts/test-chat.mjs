#!/usr/bin/env node
// Tests the live chat helpers: the word filter, the host's rate limit and
// relay decisions, and the kick ban list. No DOM, nothing to install.
//
// Run: node scripts/test-chat.mjs

import { cleanChat, makeRateLimit, CHAT_MAX, chatEnabled } from "../main-site/js/chat-core.js";
import { makeChatRelay, makeBanList } from "../main-site/js/chat-relay.js";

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

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("chat: all checks passed");
