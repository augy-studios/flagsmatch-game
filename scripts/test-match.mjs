#!/usr/bin/env node
// Tests POST /api/match's checks with a stub database: size, code, ticket,
// name and settings. Nothing to install.
//
// Run: node scripts/test-match.mjs

process.env.SUPABASE_URL = "http://stub.invalid";
process.env.SUPABASE_SERVICE_KEY = "stub";

const calls = [];
globalThis.fetch = async (url, init) => {
  const name = String(url).split("/rpc/")[1];
  const args = JSON.parse(init.body);
  calls.push({ name, args });
  if (name === "flagsmatch_match_skill") return new Response("0.75", { status: 200 });
  return new Response(JSON.stringify({ status: "waiting", ticket: "x", size: args.p_size, waited_ms: 0, searching: 0 }), { status: 200 });
};

const { default: handler } = await import("../main-site/api/match.js");

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL ${what}${detail ? `: ${detail}` : ""}`);
  }
}

async function post(body) {
  const res = { code: 200, body: null, headers: {}, headersSent: false, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; this.headersSent = true; } };
  await handler({ method: "POST", body, headers: {}, socket: {} }, res);
  return res;
}
const base = { action: "poll", client_key: "abcdefghijklmnop1234", size: 3, code: "BCDFGH", name: "  Ann  <b>", settings: { mode: "Race", n: 5, ok: true, "bad key!": "x", long: "y".repeat(100), obj: {} } };

let r = await post(base);
check("valid poll passes", r.code === 200 && r.body.status === "waiting", JSON.stringify(r.body));
const poll = calls.find((c) => c.name === "uwugames_match_poll")?.args;
check("app is flagsmatch", poll?.p_app === "flagsmatch");
check("skill comes from the server", poll?.p_skill === 0.75);
check("name cleaned", poll?.p_name === "Ann b", poll?.p_name);
check("settings cleaned", JSON.stringify(Object.keys(poll?.p_settings ?? {})) === JSON.stringify(["mode", "n", "ok", "long"]) && poll.p_settings.long.length === 40);

for (const size of [1, 9, 2.5, "x", undefined]) check(`size ${size} refused`, (await post({ ...base, size })).code === 400);
check("size 8 allowed", (await post({ ...base, size: 8 })).code === 200);
check("bad code refused", (await post({ ...base, code: "ab" })).code === 400);
check("bad client key refused", (await post({ ...base, client_key: "short" })).code === 400);
check("bad ticket refused", (await post({ ...base, ticket: "nope" })).code === 400);
check("bad action refused", (await post({ ...base, action: "x" })).code === 400);

calls.length = 0;
await post({ ...base, ticket: "123e4567-e89b-12d3-a456-426614174000" });
check("skill not recomputed mid search", !calls.some((c) => c.name === "flagsmatch_match_skill"));
r = await post({ action: "cancel", client_key: base.client_key, ticket: "123e4567-e89b-12d3-a456-426614174000" });
check("cancel", r.body?.status === "cancelled" && calls.some((c) => c.name === "uwugames_match_cancel"));

if (failed) process.exit(1);
console.log("match ok: size, code, ticket, name and settings checks, skill from the server.");
