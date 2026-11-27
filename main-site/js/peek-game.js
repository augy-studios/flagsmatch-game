// Flag Peek on screen: the new-game screen's Peek side, the stage where a
// flag shows itself a patch at a time, the guess box with its suggestions,
// and the end of a game with its own leaderboard. The rules and the score
// are js/peek.js's, which the API uses too.

import { COUNTRIES } from "./countries.js";
import { REGIONS, COUNT_PRESETS, maxCount, regionById } from "./rules.js";
import {
  ALL_SHOWN_MS,
  FLAG_MS,
  PATCHES,
  PATCH_MS,
  PATCH_FILL,
  buildPeek,
  flagPoints,
  judgePeek,
  newPeekSeed,
  packPeekLog,
  parsePeekSeed,
  patchLayout,
  patchesAt,
  peekSeedFromText,
  quantise,
  scorePeek,
} from "./peek.js";
import { flagUrl, matchAnswer, normaliseName } from "./quiz.js";
import { flagBlob } from "./view.js";
import { api } from "./api.js";
import { showPanel, backToSetup, unrankedReason, clearReplayParams } from "./game.js";
import { ReplayPlayer } from "./replay-kit.js";
import { shareReplay, sharedScoreText } from "./share.js";
import { getSettings, saveSettings } from "./settings.js";
import { copyText, escapeHtml, hydrateIcons, store } from "./ui.js";

const $ = (id) => document.getElementById(id);
const SETUP_STORAGE = "flagsmatch.peekSetup";
const BETWEEN_MS = 1600;
const QUIT_ARM_MS = 3000;
const SUGGEST_MAX = 6;
const PASTED = "A game on a pasted seed is not scored for the leaderboard, since its answers could have been seen before.";

const fmt = (n) => n.toLocaleString("en");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const patchText = (n) => `${n} ${n === 1 ? "patch" : "patches"}`;

const NAMES = COUNTRIES.map((c, i) => ({
  index: i,
  name: c.name,
  key: normaliseName(c.name),
  aliases: c.aliases.map(normaliseName).filter((a) => a.length >= 2),
})).sort((a, b) => a.name.localeCompare(b.name, "en"));

/* ---- the new-game screen ---- */

const setup = { region: "W", count: 10 };

function loadSetup() {
  const saved = store.getJSON(SETUP_STORAGE) ?? {};
  if (regionById(saved.region)) setup.region = saved.region;
  if (COUNT_PRESETS.includes(saved.count)) setup.count = saved.count;
}

function syncSetup() {
  const max = maxCount(setup.region);
  if (setup.count > max) setup.count = COUNT_PRESETS.filter((n) => n <= max).pop();
  $("peekRegionPick")
    .querySelectorAll("[data-region]")
    .forEach((b) => b.setAttribute("aria-checked", String(b.dataset.region === setup.region)));
  $("peekCountPick")
    .querySelectorAll("[data-count]")
    .forEach((b) => {
      b.setAttribute("aria-checked", String(Number(b.dataset.count) === setup.count));
      b.disabled = Number(b.dataset.count) > max;
    });
  store.set(SETUP_STORAGE, setup);
  syncSeedNote();
}

function syncSeedNote() {
  const parsed = parsePeekSeed($("peekSeedInput").value, setup);
  const note = $("peekSeedNote");
  note.classList.toggle("error", Boolean(parsed?.error));
  note.textContent = !parsed
    ? "Leave it empty for a new game, or paste a Peek seed to play that game again."
    : parsed.error
      ? parsed.error === "count"
        ? "That seed asks for more flags than the region has."
        : "That is not a Peek seed. A Peek seed looks like PW10-BXK4-M9TR."
      : `Plays ${regionById(parsed.seed.region).label}, ${plural(parsed.seed.count, "flag")}. A game on a pasted seed is not scored.`;
}

function onSeedInput() {
  const parsed = parsePeekSeed($("peekSeedInput").value, setup);
  if (parsed?.seed && !parsed.bare) {
    setup.region = parsed.seed.region;
    if (COUNT_PRESETS.includes(parsed.seed.count)) setup.count = parsed.seed.count;
  }
  syncSetup();
}

function shake(el) {
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
  el.focus();
}

let starting = false;

async function start({ fresh = false } = {}) {
  if (starting) return;
  const parsed = fresh ? null : parsePeekSeed($("peekSeedInput").value, setup);
  if (parsed?.error) {
    shake($("peekSeedInput"));
    return;
  }
  starting = true;
  $("peekStartBtn").disabled = true;
  let seed = parsed?.seed ?? null;
  let ticket = null;
  let unranked = seed ? PASTED : null;
  try {
    if (!seed) {
      $("peekStartNote").textContent = "Starting.";
      if (navigator.onLine === false) {
        unranked = unrankedReason({ code: "offline" });
      } else {
        try {
          const t = await api.start({ mode: "peek", region: setup.region, count: setup.count });
          seed = peekSeedFromText(t.seed);
          if (seed) ticket = { gameId: t.game_id };
        } catch (err) {
          unranked = unrankedReason(err);
        }
      }
      if (!seed) {
        seed = newPeekSeed(setup.region, setup.count);
        unranked ??= unrankedReason(null);
      }
    }
  } finally {
    starting = false;
    $("peekStartBtn").disabled = false;
    $("peekStartNote").textContent = "";
  }
  begin({ seed, ticket, unranked });
}

/* ---- playing ---- */

let p = null; // the game being played, or the one whose end is showing

function begin({ seed, ticket, unranked }) {
  stop();
  p = { seed, game: buildPeek(seed), entries: [], ticket, unranked, turn: 0, phase: "loading", over: false };
  showPanel("peek");
  $("peekResult").classList.add("hidden");
  $("peekReplay").classList.add("hidden");
  $("peekLive").classList.remove("hidden");
  $("peekForm").classList.remove("hidden");
  $("peekStage").classList.remove("hidden");
  $("peekSeedChip").textContent = seed.text;
  $("peekDots").innerHTML = Array.from({ length: PATCHES }, () => "<li></li>").join("");
  disarmQuit();
  sizeCanvas();
  showFlag(0);
}

function stop() {
  player?.stop();
  if (!p) return;
  cancelAnimationFrame(p.frame);
  clearTimeout(p.timer);
  p.phase = "stopped";
}

function syncHud() {
  const s = scorePeek(p.game, p.entries, { done: false });
  $("peekTurn").textContent = `Flag ${Math.min(p.turn + 1, p.game.flags.length)} of ${p.game.flags.length}`;
  $("peekScore").textContent = `${fmt(s.score)} points`;
  $("peekProgress").style.width = `${Math.round((p.entries.length / p.game.flags.length) * 100)}%`;
}

async function showFlag(i) {
  const g = p;
  g.turn = i;
  g.phase = "loading";
  g.guesses = [];
  g.shownAt = null;
  g.layout = patchLayout(g.seed, i);
  syncHud();
  setFeedback("");
  $("peekNote").textContent = "";
  $("peekInput").value = "";
  $("peekInput").disabled = false;
  $("peekGuessBtn").disabled = false;
  $("peekSkipBtn").disabled = false;
  closeSuggest();
  clearCanvas();
  try {
    g.image = await loadImage(await flagBlob(g.game.flags[i]));
  } catch {
    g.image = null;
  }
  if (p !== g || g.turn !== i) return;
  // Fetching the next one now keeps the gap between flags short.
  const next = g.game.flags[i + 1];
  if (next !== undefined) flagBlob(next).catch(() => {});
  g.phase = "live";
  g.shownAt = performance.now();
  $("peekInput").focus({ preventScroll: true });
  tick();
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function elapsed() {
  return p.shownAt === null ? 0 : performance.now() - p.shownAt;
}

function tick() {
  const g = p;
  if (!g || g.phase !== "live") return;
  const ms = elapsed();
  if (ms >= FLAG_MS) {
    endFlag("timeout", FLAG_MS);
    return;
  }
  const shown = patchesAt(ms);
  if (shown !== g.drawn) {
    g.drawn = shown;
    drawPatches(shown);
  }
  const left = Math.ceil((FLAG_MS - ms) / 1000);
  $("peekTime").textContent = `0:${String(left).padStart(2, "0")}`;
  $("peekTime").classList.toggle("warn", ms >= ALL_SHOWN_MS);
  g.frame = requestAnimationFrame(tick);
}

/* ---- the stage ---- */

function sizeCanvas() {
  const canvas = $("peekCanvas");
  const rect = $("peekStage").getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.width * 0.6 * ratio);
  canvas.style.height = `${rect.width * 0.6}px`;
  if (p?.phase === "live") drawPatches(p.drawn ?? 1);
  else if (p?.phase === "between" && p.image) drawWhole();
  // Resizing a canvas clears it; a replay on screen draws its step again.
  else if (p?.phase === "over" && player?.script) player.show(player.pos);
}

function clearCanvas() {
  const canvas = $("peekCanvas");
  canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  if (p) p.drawn = 0;
  $("peekDots")
    .querySelectorAll("li")
    .forEach((li) => li.classList.remove("on"));
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Where the flag sits on the stage: centred, as large as fits with a margin.
// The patches are windows onto it there, and it is drawn whole there too.
function flagRect(W, H, img) {
  const iw = img.naturalWidth || 300;
  const ih = img.naturalHeight || 200;
  const scale = Math.min((W * 0.86) / iw, (H * 0.86) / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h, scale };
}

function drawPatches(n) {
  const canvas = $("peekCanvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  $("peekDots")
    .querySelectorAll("li")
    .forEach((li, k) => li.classList.toggle("on", k < n));
  const img = p.image;
  if (!img) return;
  const f = flagRect(W, H, img);
  const side = Math.min(f.w / 4, f.h / 2) * PATCH_FILL;
  const radius = side * 0.08;
  for (const patch of p.layout.slice(0, n)) {
    const dx = f.x + patch.x * f.w;
    const dy = f.y + patch.y * f.h;
    ctx.save();
    roundRect(ctx, dx, dy, side, side, radius);
    ctx.clip();
    // The whole flag, in place; the clip leaves only what is under the patch.
    ctx.drawImage(img, f.x, f.y, f.w, f.h);
    ctx.restore();
    roundRect(ctx, dx + 0.5, dy + 0.5, side - 1, side - 1, radius);
    ctx.strokeStyle = "rgba(127, 127, 127, 0.55)";
    ctx.lineWidth = Math.max(1, W / 400);
    ctx.stroke();
  }
}

// The whole flag, once it is answered or out of time.
function drawWhole() {
  const canvas = $("peekCanvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const img = p.image;
  if (!img) return;
  const f = flagRect(W, H, img);
  ctx.save();
  roundRect(ctx, f.x, f.y, f.w, f.h, Math.min(f.w, f.h) * 0.03);
  ctx.clip();
  ctx.drawImage(img, f.x, f.y, f.w, f.h);
  ctx.restore();
}

/* ---- guessing ---- */

function setFeedback(text, tone = "") {
  const el = $("peekFeedback");
  el.textContent = text;
  if (tone) el.dataset.tone = tone;
  else el.removeAttribute("data-tone");
}

function guess(country, typed = "") {
  const g = p;
  if (!g || g.phase !== "live") return;
  const ms = quantise(elapsed());
  const answer = g.game.flags[g.turn];
  const verdict = judgePeek(answer, g.guesses, country);
  closeSuggest();
  $("peekInput").value = "";
  if (verdict === "unknown") {
    setFeedback(typed ? `"${typed}" is not a country in the game. That one is free.` : "Name a country.", "");
    return;
  }
  if (verdict === "again") {
    setFeedback(`${COUNTRIES[country].name} was already tried for this flag.`, "");
    return;
  }
  g.guesses.push({ country, ms });
  if (verdict === "wrong") {
    setFeedback(`Not ${COUNTRIES[country].name}.`, "bad");
    $("peekInput").focus({ preventScroll: true });
    return;
  }
  endFlag("right", ms);
}

function endFlag(end, ms) {
  const g = p;
  if (!g || g.phase !== "live") return;
  cancelAnimationFrame(g.frame);
  g.phase = "between";
  const entry = { guesses: g.guesses, end, ms: end === "timeout" ? FLAG_MS : quantise(ms) };
  g.entries.push(entry);
  const answer = g.game.flags[g.turn];
  const name = COUNTRIES[answer].name;
  closeSuggest();
  $("peekInput").disabled = true;
  $("peekGuessBtn").disabled = true;
  $("peekSkipBtn").disabled = true;
  drawWhole();
  $("peekDots")
    .querySelectorAll("li")
    .forEach((li) => li.classList.add("on"));
  $("peekNote").textContent = name;
  if (end === "right") {
    const points = flagPoints(entry.ms, entry.guesses.length - 1);
    setFeedback(`${name}, with ${patchText(patchesAt(entry.ms))} showing. ${fmt(points)} points.`, "ok");
  } else {
    setFeedback(end === "skip" ? `Skipped: it was ${name}.` : `Out of time: it was ${name}.`, "bad");
  }
  syncHud();
  g.timer = setTimeout(() => advance(g), BETWEEN_MS);
}

function advance(g) {
  if (p !== g || g.phase !== "between") return;
  clearTimeout(g.timer);
  if (g.entries.length < g.game.flags.length) showFlag(g.turn + 1);
  else finish();
}

/* ---- suggestions ----
   Names only, never flags: a flag in the list would be the answer. */

const suggest = { items: [], active: -1 };

function renderSuggest() {
  const q = normaliseName($("peekInput").value);
  const list = $("peekSuggest");
  if (!q || p?.phase !== "live") return closeSuggest();
  const starts = NAMES.filter((c) => c.key.startsWith(q) || c.aliases.some((a) => a.startsWith(q)));
  const within = NAMES.filter((c) => !starts.includes(c) && c.key.includes(q));
  suggest.items = [...starts, ...within].slice(0, SUGGEST_MAX);
  suggest.active = suggest.items.length ? 0 : -1;
  if (!suggest.items.length) return closeSuggest();
  list.innerHTML = suggest.items
    .map((c, i) => `<li id="sug-${c.index}" role="option" aria-selected="${i === suggest.active}" data-country="${c.index}">${escapeHtml(c.name)}</li>`)
    .join("");
  list.classList.remove("hidden");
  $("peekInput").setAttribute("aria-expanded", "true");
  syncSuggest();
}

function syncSuggest() {
  $("peekSuggest")
    .querySelectorAll("[role=option]")
    .forEach((el, i) => el.setAttribute("aria-selected", String(i === suggest.active)));
  const active = suggest.items[suggest.active];
  if (active) $("peekInput").setAttribute("aria-activedescendant", `sug-${active.index}`);
  else $("peekInput").removeAttribute("aria-activedescendant");
}

function closeSuggest() {
  suggest.items = [];
  suggest.active = -1;
  $("peekSuggest").classList.add("hidden");
  $("peekSuggest").innerHTML = "";
  $("peekInput").setAttribute("aria-expanded", "false");
  $("peekInput").removeAttribute("aria-activedescendant");
}

function onInputKey(e) {
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggest.items.length) {
    e.preventDefault();
    const step = e.key === "ArrowDown" ? 1 : -1;
    suggest.active = (suggest.active + step + suggest.items.length) % suggest.items.length;
    syncSuggest();
  } else if (e.key === "Escape" && suggest.items.length) {
    e.stopPropagation();
    closeSuggest();
  }
}

function onSubmit(e) {
  e.preventDefault();
  if (p?.phase === "between") return advance(p);
  const active = suggest.items[suggest.active];
  if (active) return guess(active.index);
  const text = $("peekInput").value.trim();
  if (text) guess(matchAnswer(text), text);
}

/* ---- quitting ---- */

let quitArmed = null;

function disarmQuit() {
  clearTimeout(quitArmed);
  quitArmed = null;
  $("peekQuitBtn").classList.remove("armed");
  $("peekQuitLabel").textContent = "Quit";
}

function onQuit() {
  if (!quitArmed) {
    $("peekQuitBtn").classList.add("armed");
    $("peekQuitLabel").textContent = "Press again to quit";
    quitArmed = setTimeout(disarmQuit, QUIT_ARM_MS);
    return;
  }
  disarmQuit();
  stop();
  p = null;
  backToSetup();
}

/* ---- the end ---- */

function finish() {
  const g = p;
  player?.stop();
  g.over = true;
  g.phase = "over";
  $("peekLive").classList.add("hidden");
  $("peekForm").classList.add("hidden");
  $("peekStage").classList.add("hidden");
  setFeedback("");
  $("peekNote").textContent = "";
  $("peekTime").textContent = "";
  syncHud();

  const s = scorePeek(g.game, g.entries);
  const count = g.game.flags.length;
  $("peekResultTitle").textContent = g.shared ? `A shared game: ${s.correct} of ${count} right` : `${s.correct} of ${count} right`;
  $("peekResultReason").textContent = `${regionById(g.seed.region).label}, ${plural(count, "flag")}`;
  $("peekResultScore").textContent = g.shared
    ? sharedScoreText(g.verified)
    : `${fmt(s.score)} points` + (s.bonus ? `, ${fmt(s.bonus)} of them for finishing.` : ".");
  $("peekSummary").innerHTML = g.entries
    .map((e, i) => {
      const country = g.game.flags[i];
      const points = s.flags[i].points;
      const how =
        e.end === "right" ? `${patchText(patchesAt(e.ms))}${g.shared ? "" : `, ${fmt(points)}`}` : e.end === "skip" ? "skipped" : "out of time";
      return (
        `<li class="${e.end === "right" ? "ok" : "bad"}"><img src="${flagUrl(country)}" alt="" loading="lazy">` +
        `<span class="peek-sum-name">${escapeHtml(COUNTRIES[country].name)}</span><span class="peek-sum-how">${how}</span></li>`
      );
    })
    .join("");
  $("peekResultSeed").textContent = `Seed ${g.seed.text}`;
  $("peekCopySeedLabel").textContent = "Copy seed";

  $("peekShareLabel").textContent = "Share replay";
  $("peekAgainLabel").textContent = g.shared ? "Play this seed" : "Play again";
  $("peekNewGameLabel").textContent = g.shared ? "Close replay" : "New game";

  resetSubmit();
  const ranked = !g.shared && Boolean(g.ticket) && !g.unranked;
  $("peekSubmitForm").classList.toggle("hidden", !ranked);
  const why = g.shared ? "" : g.unranked ?? (g.ticket ? "" : "This game is not scored for the leaderboard.");
  $("peekNotScored").textContent = why;
  $("peekNotScored").classList.toggle("hidden", !why);
  $("peekNameInput").value = getSettings().name ?? "";
  $("peekResult").classList.remove("hidden");
  hydrateIcons($("peekResult"));
  const autoplay = getSettings().auto_replay || g.shared;
  $("peekWatchBtn").classList.toggle("hidden", autoplay);
  if (autoplay) watchReplay(g);
  $("peekResultTitle").focus({ preventScroll: true });
  if (ranked) reportFinish(g);
}

/* ---- the replay ----
   Each flag plays back as it went: its first patch, every patch opening
   and every guess at the time it came, then the whole flag. */

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

function peekScript(g) {
  const steps = [];
  const items = [];
  const s = scorePeek(g.game, g.entries);
  g.entries.forEach((e, i) => {
    const name = COUNTRIES[g.game.flags[i]].name;
    const head = `Flag ${i + 1} of ${g.entries.length}`;
    const moments = [{ ms: 0, kind: "start" }];
    for (let k = 1; k < PATCHES && k * PATCH_MS < e.ms; k++) moments.push({ ms: k * PATCH_MS, kind: "patch", n: k + 1 });
    e.guesses.forEach((guess, n) => {
      if (e.end === "right" && n === e.guesses.length - 1) return;
      moments.push({ ms: guess.ms, kind: "guess", country: guess.country, n: n + 1 });
    });
    moments.push({ ms: e.ms, kind: "end" });
    moments.sort((a, b) => a.ms - b.ms || (a.kind === "end") - (b.kind === "end"));
    const first = steps.length;
    moments.forEach((m, j) => {
      const nextMs = moments[j + 1]?.ms;
      const label =
        m.kind === "start"
          ? `${head}: the first patch.`
          : m.kind === "patch"
            ? `${head}: patch ${m.n} opens, at ${secs(m.ms)}.`
            : m.kind === "guess"
              ? `${head}: not ${COUNTRIES[m.country].name}, at ${secs(m.ms)}.`
              : e.end === "right"
                ? `${head}: ${name}, at ${secs(m.ms)}, with ${patchText(patchesAt(m.ms))} showing.`
                : e.end === "skip"
                  ? `${head}: skipped at ${secs(m.ms)}. It was ${name}.`
                  : `${head}: out of time. It was ${name}.`;
      steps.push({ hold: nextMs === undefined ? 1800 : nextMs - m.ms, label, flag: i, moment: m, done: m.kind === "end" ? i + 1 : i });
    });
    const mark = e.end === "right" ? "ok" : e.end === "skip" ? "skip" : "bad";
    items.push({ text: name, mark, icon: { ok: "check", skip: "skip", bad: "clock" }[mark], step: first, label: `${head}, ${name}, ${e.end === "right" ? "right" : e.end === "skip" ? "skipped" : "out of time"}` });
  });
  let running = 0;
  const after = s.flags.map((f) => (running += f.points));
  return {
    steps,
    items,
    render(k) {
      const step = steps[k];
      const { flag, moment } = step;
      p.turn = flag;
      p.layout = patchLayout(g.seed, flag);
      p.image = g.images?.[flag] ?? null;
      const e = g.entries[flag];
      if (moment.kind === "end") {
        drawWhole();
        $("peekDots")
          .querySelectorAll("li")
          .forEach((li) => li.classList.add("on"));
        $("peekNote").textContent = COUNTRIES[g.game.flags[flag]].name;
      } else {
        drawPatches(patchesAt(moment.ms));
        $("peekNote").textContent = "";
      }
      const wrong = e.guesses.filter((x) => x.ms <= moment.ms && x.country !== g.game.flags[flag]).map((x) => COUNTRIES[x.country].name);
      setFeedback(wrong.length ? `Not ${wrong.join(", not ")}.` : "", wrong.length ? "bad" : "");
      const right = g.entries.slice(0, step.done).filter((x) => x.end === "right").length;
      const points = (step.done ? after[step.done - 1] : 0) + (k === steps.length - 1 ? s.bonus : 0);
      $("peekTurn").textContent = `Flag ${flag + 1} of ${g.entries.length}`;
      $("peekScore").textContent = g.shared ? `${right} right` : `${fmt(points)} points`;
      $("peekTime").textContent = clockShort(moment.ms);
      $("peekProgress").style.width = `${Math.round((step.done / g.entries.length) * 100)}%`;
    },
  };
}

const clockShort = (ms) => `0:${String(Math.floor(ms / 1000)).padStart(2, "0")}`;

let player = null;
const rankedId = (record) => (record.ticket && !record.unranked && !record.shared ? record.ticket.gameId : null);

// Every flag of the game ready to draw, then the replay.
async function watchReplay(g) {
  $("peekWatchBtn").classList.add("hidden");
  $("peekStage").classList.remove("hidden");
  $("peekReplay").classList.remove("hidden");
  if (!$("peekDots").children.length) $("peekDots").innerHTML = Array.from({ length: PATCHES }, () => "<li></li>").join("");
  sizeCanvas();
  g.images ??= await Promise.all(g.game.flags.map((c) => flagBlob(c).then(loadImage).catch(() => null)));
  if (p !== g) return;
  player.load(peekScript(g), { autoplay: true });
}

// A shared game, from a link: { seed, game_, entries }.
export function watchPeek(record) {
  stop();
  p = { seed: record.seed, game: record.game_, entries: record.entries, ticket: null, unranked: null, shared: true, verified: record.verified, turn: 0, phase: "over" };
  showPanel("peek");
  $("peekSeedChip").textContent = record.seed.text;
  $("peekLive").classList.add("hidden");
  $("peekForm").classList.add("hidden");
  finish();
}

async function reportFinish(record) {
  try {
    record.server = await api.finish(record.ticket.gameId, packPeekLog(record.entries));
    if (p !== record) return;
    const local = scorePeek(record.game, record.entries).score;
    if (record.server.score !== local) console.warn("server scored", record.server.score, "page scored", local);
    const s = getSettings();
    if (s.auto_submit && s.name) submit(s.name);
  } catch (err) {
    if (p !== record || err.code === "offline") return;
    $("peekSubmitForm").classList.add("hidden");
    $("peekNotScored").textContent = err.message || "This game could not be scored.";
    $("peekNotScored").classList.remove("hidden");
  }
}

function resetSubmit() {
  $("peekSubmitMsg").textContent = "";
  $("peekSubmitBtn").disabled = false;
  $("peekSubmitted").classList.add("hidden");
}

async function submit(name) {
  const record = p;
  if (!record?.ticket || record.submitted) return;
  $("peekSubmitBtn").disabled = true;
  $("peekSubmitMsg").textContent = "";
  try {
    const r = await api.submit(record.ticket.gameId, packPeekLog(record.entries), name);
    record.submitted = true;
    saveSettings({ name: r.name });
    if (p !== record) return;
    $("peekSubmitForm").classList.add("hidden");
    $("peekSubmittedText").textContent =
      `Added as ${r.name}: ${fmt(r.score)} points, ${r.correct} right. ` +
      `Best ${fmt(r.best_score)}, number ${r.rank}. ` +
      `Total ${fmt(r.total)} over ${plural(r.games, "game")}, number ${r.total_rank}.`;
    $("peekSubmitted").classList.remove("hidden");
  } catch (err) {
    if (p !== record) return;
    $("peekSubmitBtn").disabled = false;
    $("peekSubmitMsg").textContent =
      err.code === "offline" ? "Adding a game needs a connection. Try again once you are online." : err.message || "That did not go through.";
    if (["already_submitted", "implausible", "pasted_seed", "expired", "not_yours", "mismatch"].includes(err.code)) {
      $("peekSubmitBtn").disabled = true;
    }
  }
}

/* ---- wiring ---- */

export function initPeek() {
  loadSetup();
  $("peekRegionPick").innerHTML = REGIONS.map(
    (r) => `<button class="mode-btn" type="button" role="radio" aria-checked="false" data-region="${r.id}">${r.label}</button>`
  ).join("");
  $("peekCountPick").innerHTML = COUNT_PRESETS.map(
    (n) => `<button class="mode-btn" type="button" role="radio" aria-checked="false" data-count="${n}">${n}</button>`
  ).join("");
  syncSetup();

  $("peekRegionPick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-region]");
    if (!btn) return;
    setup.region = btn.dataset.region;
    syncSetup();
  });
  $("peekCountPick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-count]");
    if (!btn || btn.disabled) return;
    setup.count = Number(btn.dataset.count);
    syncSetup();
  });
  $("peekSeedInput").addEventListener("input", onSeedInput);
  $("peekSeedInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") start();
  });
  $("peekSeedClear").addEventListener("click", () => {
    $("peekSeedInput").value = "";
    syncSeedNote();
    $("peekSeedInput").focus();
  });
  $("peekStartBtn").addEventListener("click", () => start());

  $("peekInput").addEventListener("input", renderSuggest);
  $("peekInput").addEventListener("keydown", onInputKey);
  $("peekInput").addEventListener("blur", () => setTimeout(closeSuggest, 150));
  $("peekSuggest").addEventListener("mousedown", (e) => e.preventDefault());
  $("peekSuggest").addEventListener("click", (e) => {
    const item = e.target.closest("[data-country]");
    if (item) guess(Number(item.dataset.country));
  });
  $("peekForm").addEventListener("submit", onSubmit);
  $("peekSkipBtn").addEventListener("click", () => {
    if (p?.phase === "live") endFlag("skip", Math.max(elapsed(), 300));
  });
  $("peekQuitBtn").addEventListener("click", onQuit);
  $("peekSeedChip").addEventListener("click", async () => {
    const text = $("peekSeedChip").textContent;
    if (text && (await copyText(text))) {
      $("peekSeedChip").textContent = "Copied";
      setTimeout(() => ($("peekSeedChip").textContent = text), 1200);
    }
  });
  $("peekCopySeedBtn").addEventListener("click", async () => {
    if (p) $("peekCopySeedLabel").textContent = (await copyText(p.seed.text)) ? "Copied" : "Copy failed";
  });
  $("peekSubmitForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("peekNameInput").value.trim();
    if (!name) {
      $("peekSubmitMsg").textContent = "Enter a name.";
      $("peekNameInput").focus();
      return;
    }
    submit(name);
  });
  $("peekAgainBtn").addEventListener("click", () => {
    if (p?.shared) {
      const seed = p.seed.text;
      clearReplayParams();
      $("peekSeedInput").value = seed;
      onSeedInput();
      start();
      return;
    }
    $("peekSeedInput").value = "";
    syncSeedNote();
    start({ fresh: true });
  });
  $("peekNewGameBtn").addEventListener("click", () => {
    if (p?.shared) clearReplayParams();
    stop();
    p = null;
    backToSetup();
  });
  player = new ReplayPlayer($("peekReplay"));
  $("peekWatchBtn").addEventListener("click", () => {
    if (p) watchReplay(p);
  });
  $("peekShareBtn").addEventListener("click", () => {
    if (!p) return;
    shareReplay({ game: "peek", seed: p.seed.text, log: packPeekLog(p.entries), mode: null, game_id: rankedId(p) }, $("peekShareLabel"), {
      text: `Watch this game of Flag Peek, seed ${p.seed.text}.`,
    });
  });
  window.addEventListener("resize", () => {
    if (p && !$("peek").classList.contains("hidden")) sizeCanvas();
  });
  // A tab put away mid-flag would come back to a flag long out of time;
  // the clock keeps running either way, as the server's does.
}
