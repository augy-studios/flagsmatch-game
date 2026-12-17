#!/usr/bin/env node
// Tests how a reload reads back a remembered online match: the shape, the
// 15 minute limit, and what a damaged or tampered record does. No DOM.
//
// Run: node scripts/test-resume.mjs

import { matchRecord, parseMatch, RESUME_MAX_MS } from "../main-site/js/resume.js";

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}

const now = 1_000_000_000_000;
const info = { role: "host", code: "BCDFGH", size: 4, players: [{ name: "Ann", host: true }, { name: "Bob", host: false }], settings: { mode: "Race" }, at: now };
const plan = { region: "W", difficulty: "N", count: 10, seed: null };
const host = JSON.stringify(matchRecord(info, { plan, format: "race" }));
const guest = JSON.stringify(matchRecord({ ...info, role: "guest" }));

const h = parseMatch(host, now + 1000);
check("host round trips", h?.role === "host" && h.code === "BCDFGH" && h.format === "race" && h.plan.count === 10 && h.plan.seed === null);
check("host keeps the players", h?.players.length === 2 && h.players[0].host === true);
const g = parseMatch(guest, now + 1000);
check("guest round trips", g?.role === "guest" && g.code === "BCDFGH" && g.plan === undefined);
check("guest carries no plan", !("plan" in JSON.parse(guest)));

check("fresh at 14 minutes", parseMatch(host, now + RESUME_MAX_MS - 1000) !== null);
check("expired after 15 minutes", parseMatch(host, now + RESUME_MAX_MS + 1) === null);
check("a time in the future is refused", parseMatch(host, now - 10 * 60 * 1000) === null);
check("missing", parseMatch(null, now) === null);
check("not JSON", parseMatch("{nope", now) === null);
check("not an object", parseMatch("[1,2]", now) === null && parseMatch("7", now) === null);

const plain = parseMatch(JSON.stringify(matchRecord({ ...info, size: 2, players: [], settings: {} }, { plan, format: "turns" })), now + 1000);
check("a plain hosted party round trips with no players", plain?.role === "host" && plain.players.length === 0 && plain.format === "turns" && plain.size === 2);

const bad = (what, change) => {
  const r = JSON.parse(host);
  change(r);
  check(what, parseMatch(JSON.stringify(r), now + 1000) === null);
};
bad("bad role", (r) => (r.role = "admin"));
bad("bad code", (r) => (r.code = "abc"));
bad("code with letters the alphabet lacks", (r) => (r.code = "AEIOU1"));
bad("size too big", (r) => (r.size = 99));
bad("size not an integer", (r) => (r.size = 2.5));
bad("host without a plan", (r) => delete r.plan);
bad("host with an unknown mode", (r) => (r.format = "solo"));
bad("host with an unknown region", (r) => (r.plan.region = "Z"));
bad("host with too many flags", (r) => (r.plan.count = 100000));
bad("host with a long seed", (r) => (r.plan.seed = "x".repeat(40)));
bad("players not a list", (r) => (r.players = "Ann"));

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("resume: records round trip, expire after 15 minutes and refuse damaged ones.");
