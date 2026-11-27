// Pinpoint on screen: the map, which zooms to each country and points at
// it, and which the player can drag and zoom; naming the country with
// suggestions; finding its flag among all of them with filters on what is
// on a flag; and the end of a game with its own leaderboard. The rules and
// the score are js/pinpoint.js's, which the API uses too.

import { COUNTRIES } from "./countries.js";
import { REGIONS, COUNT_PRESETS, maxCount, regionById } from "./rules.js";
import { MAP_WIDTH, MAP_HEIGHT, PATHS, POINTS, BOXES, DOTS, REST } from "./mapdata.js";
import { CATEGORIES } from "./grid.js";
import {
  NO_FLAG,
  buildPin,
  flagPoints,
  judgeName,
  namePoints,
  newPinSeed,
  packPinLog,
  parsePinSeed,
  pinSeedFromText,
  quantise,
  scorePin,
} from "./pinpoint.js";
import { flagUrl, matchAnswer } from "./quiz.js";
import { flagBlob } from "./view.js";
import { hashString, randomSource } from "./seed.js";
import { attachSuggest } from "./suggest.js";
import { api } from "./api.js";
import { showPanel, backToSetup, unrankedReason, clearReplayParams } from "./game.js";
import { ReplayPlayer } from "./replay-kit.js";
import { shareReplay, sharedScoreText } from "./share.js";
import { getSettings, saveSettings } from "./settings.js";
import { copyText, escapeHtml, hydrateIcons, store } from "./ui.js";

const $ = (id) => document.getElementById(id);
const SETUP_STORAGE = "flagsmatch.pinSetup";
const QUIT_ARM_MS = 3000;
const ZOOM_MS = 1100;
const PASTED = "A game on a pasted seed is not scored for the leaderboard, since its answers could have been seen before.";

const fmt = (n) => n.toLocaleString("en");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clock = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Only what is on a flag: where it is was the name half's question.
const FILTERS = CATEGORIES.filter((c) => !c.id.startsWith("n-") && ["colour", "count", "mark"].includes(c.kind));
const DOT_SET = new Set(DOTS);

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
  $("pinRegionPick")
    .querySelectorAll("[data-region]")
    .forEach((b) => b.setAttribute("aria-checked", String(b.dataset.region === setup.region)));
  $("pinCountPick")
    .querySelectorAll("[data-count]")
    .forEach((b) => {
      b.setAttribute("aria-checked", String(Number(b.dataset.count) === setup.count));
      b.disabled = Number(b.dataset.count) > max;
    });
  store.set(SETUP_STORAGE, setup);
  syncSeedNote();
}

function syncSeedNote() {
  const parsed = parsePinSeed($("pinSeedInput").value, setup);
  const note = $("pinSeedNote");
  note.classList.toggle("error", Boolean(parsed?.error));
  note.textContent = !parsed
    ? "Leave it empty for a new game, or paste a Pinpoint seed to play that game again."
    : parsed.error
      ? parsed.error === "count"
        ? "That seed asks for more countries than the region has."
        : "That is not a Pinpoint seed. A Pinpoint seed looks like MW10-BXK4-M9TR."
      : `Plays ${regionById(parsed.seed.region).label}, ${parsed.seed.count} ${parsed.seed.count === 1 ? "country" : "countries"}. A game on a pasted seed is not scored.`;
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
  const parsed = fresh ? null : parsePinSeed($("pinSeedInput").value, setup);
  if (parsed?.error) {
    shake($("pinSeedInput"));
    return;
  }
  starting = true;
  $("pinStartBtn").disabled = true;
  let seed = parsed?.seed ?? null;
  let ticket = null;
  let unranked = seed ? PASTED : null;
  try {
    if (!seed) {
      $("pinStartNote").textContent = "Starting.";
      if (navigator.onLine === false) {
        unranked = unrankedReason({ code: "offline" });
      } else {
        try {
          const t = await api.start({ mode: "pinpoint", region: setup.region, count: setup.count });
          seed = pinSeedFromText(t.seed);
          if (seed) ticket = { gameId: t.game_id };
        } catch (err) {
          unranked = unrankedReason(err);
        }
      }
      if (!seed) {
        seed = newPinSeed(setup.region, setup.count);
        unranked ??= unrankedReason(null);
      }
    }
  } finally {
    starting = false;
    $("pinStartBtn").disabled = false;
    $("pinStartNote").textContent = "";
  }
  begin({ seed, ticket, unranked });
}

/* ---- the map ----
   One SVG on the plane mapdata.js draws on. The view is its viewBox,
   { x, y, w }, its height following the box on screen. */

const view = { x: 0, y: 0, w: MAP_WIDTH };
let mapBuilt = false;
let anim = 0;

const aspect = () => {
  const r = $("pinMap").getBoundingClientRect();
  return r.width ? r.height / r.width : 0.62;
};

function buildMap() {
  if (mapBuilt) return;
  mapBuilt = true;
  const svg = $("pinMap");
  const paths = COUNTRIES.map((c) => (PATHS[c.code] ? `<path class="pin-country" data-code="${c.code}" d="${PATHS[c.code]}"/>` : "")).join("");
  const dots = DOTS.map((code) => `<circle class="pin-dot" data-code="${code}" cx="${POINTS[code][0]}" cy="${POINTS[code][1]}" r="20"/>`).join("");
  svg.innerHTML =
    `<rect class="pin-sea" x="${-MAP_WIDTH}" y="${-MAP_HEIGHT}" width="${MAP_WIDTH * 3}" height="${MAP_HEIGHT * 3}"/>` +
    `<path class="pin-rest" d="${REST}"/>${paths}<g id="pinDots">${dots}</g>` +
    `<g id="pinMarker" class="pin-marker hidden"><path d="M0 0C-5-9-11-15-11-23a11 11 0 1 1 22 0c0 8-6 14-11 23Z"/><circle cx="0" cy="-23" r="4.2"/></g>`;
  wirePanZoom(svg);
}

function applyView() {
  const svg = $("pinMap");
  const h = view.w * aspect();
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${h}`);
  // Dots and the pointer stay the same size on screen at any zoom.
  const px = view.w / (svg.getBoundingClientRect().width || 600);
  svg.querySelectorAll(".pin-dot").forEach((d) => d.setAttribute("r", String(Math.max(px * 5, 2))));
  const marker = $("pinMarker");
  if (p?.target !== undefined) {
    const [mx, my] = POINTS[COUNTRIES[p.target].code];
    marker.setAttribute("transform", `translate(${mx} ${my}) scale(${px * 1.4})`);
  }
}

function clampView() {
  view.w = Math.max(120, Math.min(MAP_WIDTH * 1.1, view.w));
  const h = view.w * aspect();
  view.x = Math.max(-view.w * 0.5, Math.min(MAP_WIDTH - view.w * 0.5, view.x));
  view.y = Math.max(-h * 0.5, Math.min(MAP_HEIGHT - h * 0.5, view.y));
}

function worldView() {
  const a = aspect();
  const w = Math.max(MAP_WIDTH, MAP_HEIGHT / a);
  return { x: (MAP_WIDTH - w) / 2, y: (MAP_HEIGHT - w * a) / 2, w };
}

// Wide enough to show the country and its neighbours.
function targetView(code) {
  const [x0, y0, x1, y1] = BOXES[code];
  const [cx, cy] = POINTS[code];
  const a = aspect();
  const w = Math.max((x1 - x0) * 2.4, ((y1 - y0) * 2.4) / a, DOT_SET.has(code) ? 600 : 900);
  return { x: cx - w / 2, y: cy - (w * a) / 2, w: Math.min(w, MAP_WIDTH) };
}

function animateTo(to, ms = ZOOM_MS) {
  cancelAnimationFrame(anim);
  const from = { ...view };
  const a = aspect();
  const fc = [from.x + from.w / 2, from.y + (from.w * a) / 2];
  const tc = [to.x + to.w / 2, to.y + (to.w * a) / 2];
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      view.w = Math.exp(Math.log(from.w) + (Math.log(to.w) - Math.log(from.w)) * e);
      const cx = fc[0] + (tc[0] - fc[0]) * e;
      const cy = fc[1] + (tc[1] - fc[1]) * e;
      view.x = cx - view.w / 2;
      view.y = cy - (view.w * a) / 2;
      applyView();
      if (t < 1) anim = requestAnimationFrame(step);
      else resolve();
    };
    anim = requestAnimationFrame(step);
  });
}

// Zoom by `factor` (under 1 is in) about a point on screen, given as a
// fraction of the map's width and height.
function zoomAbout(factor, fx = 0.5, fy = 0.5) {
  cancelAnimationFrame(anim);
  const a = aspect();
  const px = view.x + view.w * fx;
  const py = view.y + view.w * a * fy;
  view.w *= factor;
  clampView();
  view.x = px - view.w * fx;
  view.y = py - view.w * aspect() * fy;
  clampView();
  applyView();
}

function wirePanZoom(svg) {
  const pointers = new Map();
  let pinch = null;
  svg.addEventListener("pointerdown", (e) => {
    cancelAnimationFrame(anim);
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = null;
  });
  svg.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const rect = svg.getBoundingClientRect();
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      const scale = view.w / rect.width;
      view.x -= (e.clientX - prev.x) * scale;
      view.y -= (e.clientY - prev.y) * scale;
      clampView();
      applyView();
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch) zoomAbout(pinch / dist, (mid.x - rect.left) / rect.width, (mid.y - rect.top) / rect.height);
      pinch = dist;
    }
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    pinch = null;
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAbout(Math.exp(e.deltaY * 0.0015), (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
    },
    { passive: false }
  );
}

function markTarget(code) {
  const svg = $("pinMap");
  svg.querySelectorAll(".target").forEach((el) => el.classList.remove("target"));
  svg.querySelectorAll(`[data-code="${code}"]`).forEach((el) => el.classList.add("target"));
  // Drawn last, so its border is not under a neighbour's.
  const path = svg.querySelector(`path[data-code="${code}"]`);
  if (path) path.parentNode.insertBefore(path, $("pinDots"));
}

/* ---- playing ---- */

let p = null;

function begin({ seed, ticket, unranked }) {
  stop();
  buildMap();
  p = { seed, game: buildPin(seed), entries: [], ticket, unranked, turn: 0, phase: "zoom", over: false };
  showPanel("pin");
  $("pinResult").classList.add("hidden");
  $("pinReplay").classList.add("hidden");
  $("pinLive").classList.remove("hidden");
  $("pinMapWrap").classList.remove("hidden");
  $("pinSeedChip").textContent = seed.text;
  disarmQuit();
  Object.assign(view, worldView());
  applyView();
  p.clock = setInterval(syncClock, 500);
  startRound(0);
}

function stop() {
  player?.stop();
  if (!p) return;
  cancelAnimationFrame(anim);
  clearInterval(p.clock);
  p.phase = "stopped";
}

function syncHud() {
  const s = scorePin(p.game, p.entries, { done: false });
  const n = p.game.countries.length;
  $("pinTurn").textContent = `Country ${Math.min(p.turn + 1, n)} of ${n}`;
  $("pinScore").textContent = `${fmt(s.score)} points`;
  $("pinProgress").style.width = `${Math.round((p.entries.length / n) * 100)}%`;
}

function syncClock() {
  if (!p) return;
  const since = p.phase === "name" ? p.shownAt : p.phase === "flag" ? p.flagAt : null;
  $("pinTime").textContent = since === null ? "" : clock(performance.now() - since);
}

function setFeedback(text, tone = "") {
  const el = $("pinFeedback");
  el.textContent = text;
  if (tone) el.dataset.tone = tone;
  else el.removeAttribute("data-tone");
}

async function startRound(i) {
  const g = p;
  g.turn = i;
  g.phase = "zoom";
  g.target = g.game.countries[i];
  g.round = { names: [], nameEnd: null, nameMs: 0, flag: NO_FLAG, flagMs: 0 };
  g.shownAt = null;
  g.flagAt = null;
  syncHud();
  setFeedback("");
  $("pinNameStage").classList.remove("hidden");
  $("pinFlagStage").classList.add("hidden");
  $("pinNextBtn").classList.add("hidden");
  $("pinGiveUpBtn").classList.remove("hidden");
  $("pinGiveUpLabel").textContent = "Give up the name";
  $("pinInput").value = "";
  $("pinInput").disabled = true;
  $("pinGuessBtn").disabled = true;
  const code = COUNTRIES[g.target].code;
  markTarget(code);
  $("pinMarker").classList.add("hidden");
  // Out to the world, then in: where the last one was says nothing.
  if (i > 0) await animateTo(worldView(), 600);
  if (p !== g || g.turn !== i) return;
  $("pinMarker").classList.remove("hidden");
  await animateTo(targetView(code));
  if (p !== g || g.turn !== i) return;
  g.phase = "name";
  g.shownAt = performance.now();
  $("pinInput").disabled = false;
  $("pinGuessBtn").disabled = false;
  $("pinInput").focus({ preventScroll: true });
}

const since = (t) => quantise(performance.now() - t);

function guessName(country, typed = "") {
  const g = p;
  if (!g || g.phase !== "name") return;
  const ms = since(g.shownAt);
  const verdict = judgeName(g.target, g.round.names, country);
  suggest.close();
  $("pinInput").value = "";
  if (verdict === "unknown") return setFeedback(typed ? `"${typed}" is not a country in the game. That one is free.` : "Name a country.");
  if (verdict === "again") return setFeedback(`${COUNTRIES[country].name} was already tried.`);
  g.round.names.push({ country, ms });
  if (verdict === "wrong") {
    setFeedback(`Not ${COUNTRIES[country].name}.`, "bad");
    $("pinInput").focus({ preventScroll: true });
    return;
  }
  g.round.nameEnd = "right";
  g.round.nameMs = ms;
  setFeedback(`${COUNTRIES[g.target].name}: ${fmt(namePoints(g.round))} points. Now its flag.`, "ok");
  toFlags();
}

function giveUpName() {
  const g = p;
  if (!g || g.phase !== "name") return;
  g.round.nameEnd = "gaveup";
  g.round.nameMs = since(g.shownAt);
  setFeedback(`It was ${COUNTRIES[g.target].name}. You can still find its flag.`, "bad");
  toFlags();
}

/* ---- the flag half ---- */

const filters = new Map(); // filter id -> 1 only these, -1 left out

function toFlags() {
  const g = p;
  g.phase = "flag";
  suggest.close();
  $("pinNameStage").classList.add("hidden");
  $("pinFlagStage").classList.remove("hidden");
  $("pinGiveUpLabel").textContent = "I don't know the flag";
  $("pinFlagPrompt").innerHTML = `Find the flag of <strong>${escapeHtml(COUNTRIES[g.target].name)}</strong>.`;
  filters.clear();
  // In an order of their own each round, so where a flag sits says nothing.
  const rand = randomSource(hashString(`pinpoint-flags|${g.seed.text}|${g.turn}`));
  g.order = COUNTRIES.map((_, i) => i);
  for (let i = g.order.length - 1; i > 0; i--) {
    const j = rand() % (i + 1);
    [g.order[i], g.order[j]] = [g.order[j], g.order[i]];
  }
  renderFlags();
  g.flagAt = performance.now();
  $("pinFilters").querySelector("button")?.focus({ preventScroll: true });
}

function shownFlags() {
  return p.order.filter((i) => {
    for (const [id, v] of filters) {
      const has = FILTERS.find((f) => f.id === id).members.has(i);
      if ((v > 0) !== has) return false;
    }
    return true;
  });
}

function renderFlags() {
  const shown = shownFlags();
  const groups = [
    ["colour", "Colours"],
    ["count", "How many colours"],
    ["mark", "On the flag"],
  ];
  $("pinFilters").innerHTML = groups
    .map(
      ([kind, label]) =>
        `<div class="filter-group"><p class="filter-label">${label}</p><div class="tag-row">` +
        FILTERS.filter((f) => f.kind === kind)
          .map((f) => {
            const v = filters.get(f.id) ?? 0;
            const n = shown.filter((i) => f.members.has(i)).length;
            return (
              `<button class="tag-chip${v > 0 ? " on" : v < 0 ? " out" : ""}" type="button" data-filter="${f.id}" aria-pressed="${v !== 0}">` +
              (f.kind === "colour" ? `<span class="swatch-mini c-${f.group}" aria-hidden="true"></span>` : "") +
              `${escapeHtml(f.label)} <span class="tag-count">${n}</span></button>`
            );
          })
          .join("") +
        `</div></div>`
    )
    .join("");
  $("pinFlagCount").textContent = `${plural(shown.length, "flag")} left. Tap a trait once to keep only flags with it, twice to drop them.`;
  // Each tile names neither its country nor its file: the flag comes as a
  // blob (as in Classic and Peek), and the tile's place in p.tiles is
  // all the page holds.
  p.tiles = shown;
  $("pinFlags").innerHTML = shown
    .map((_, k) => `<button class="pin-flag" type="button" data-tile="${k}" aria-label="Flag ${k + 1} of ${shown.length}"><img alt="" draggable="false"></button>`)
    .join("");
  const imgs = $("pinFlags").querySelectorAll("img");
  shown.forEach((country, k) => {
    flagBlob(country)
      .then((url) => {
        if (p?.tiles === shown) imgs[k].src = url;
      })
      .catch(() => {});
  });
}

function onFilter(e) {
  const btn = e.target.closest("[data-filter]");
  if (!btn || p?.phase !== "flag") return;
  const id = btn.dataset.filter;
  const v = filters.get(id) ?? 0;
  if (v === 0) filters.set(id, 1);
  else if (v > 0) filters.set(id, -1);
  else filters.delete(id);
  renderFlags();
}

function pickFlag(flag) {
  const g = p;
  if (!g || g.phase !== "flag") return;
  g.round.flag = flag;
  g.round.flagMs = since(g.flagAt);
  endRound();
}

function endRound() {
  const g = p;
  g.phase = "between";
  g.entries.push(g.round);
  const right = g.round.flag === g.target;
  const name = namePoints(g.round);
  const flag = flagPoints(g.round, g.target);
  // Show the right flag, and the one picked if it was not.
  $("pinFlags").innerHTML =
    `<div class="pin-answer"><img src="${flagUrl(g.target)}" alt="Flag of ${escapeHtml(COUNTRIES[g.target].name)}"><span>${escapeHtml(COUNTRIES[g.target].name)}</span></div>` +
    (g.round.flag !== NO_FLAG && !right
      ? `<div class="pin-answer wrong"><img src="${flagUrl(g.round.flag)}" alt="Flag of ${escapeHtml(COUNTRIES[g.round.flag].name)}"><span>You picked ${escapeHtml(COUNTRIES[g.round.flag].name)}</span></div>`
      : "");
  $("pinFilters").innerHTML = "";
  $("pinFlagCount").textContent = "";
  setFeedback(
    `Name ${g.round.nameEnd === "right" ? `+${fmt(name)}` : "given up"}, flag ${right ? `+${fmt(flag)}` : g.round.flag === NO_FLAG ? "not picked" : "wrong"}.`,
    right && g.round.nameEnd === "right" ? "ok" : "bad"
  );
  $("pinGiveUpBtn").classList.add("hidden");
  $("pinNextBtn").classList.remove("hidden");
  $("pinNextBtn").focus({ preventScroll: true });
  syncHud();
}

function next() {
  const g = p;
  if (!g || g.phase !== "between") return;
  if (g.entries.length < g.game.countries.length) startRound(g.turn + 1);
  else finish();
}

/* ---- quitting ---- */

let quitArmed = null;

function disarmQuit() {
  clearTimeout(quitArmed);
  quitArmed = null;
  $("pinQuitBtn").classList.remove("armed");
  $("pinQuitLabel").textContent = "Quit";
}

function onQuit() {
  if (!quitArmed) {
    $("pinQuitBtn").classList.add("armed");
    $("pinQuitLabel").textContent = "Press again to quit";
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
  g.phase = "over";
  clearInterval(g.clock);
  $("pinLive").classList.add("hidden");
  $("pinNameStage").classList.add("hidden");
  $("pinFlagStage").classList.add("hidden");
  $("pinMapWrap").classList.add("hidden");
  $("pinTime").textContent = "";
  setFeedback("");
  syncHud();

  const s = scorePin(g.game, g.entries);
  const n = g.game.countries.length;
  $("pinResultTitle").textContent = `${g.shared ? "A shared game: " : ""}${s.correct} of ${n} named and flagged`;
  $("pinResultReason").textContent = `${regionById(g.seed.region).label}, ${n} ${n === 1 ? "country" : "countries"}`;
  $("pinResultScore").textContent = g.shared
    ? sharedScoreText(g.verified)
    : `${fmt(s.score)} points` + (s.bonus ? `, ${fmt(s.bonus)} of them for finishing.` : ".");
  $("pinSummary").innerHTML = g.entries
    .map((e, i) => {
      const country = g.game.countries[i];
      const r = s.rounds[i];
      const how = g.shared
        ? `name ${r.nameRight ? "right" : "given up"}, flag ${r.flagRight ? "right" : "missed"}`
        : `name ${r.nameRight ? fmt(r.name) : "given up"}, flag ${r.flagRight ? fmt(r.flag) : "missed"}`;
      return (
        `<li class="${r.both ? "ok" : "bad"}"><img src="${flagUrl(country)}" alt="" loading="lazy">` +
        `<span class="peek-sum-name">${escapeHtml(COUNTRIES[country].name)}</span><span class="peek-sum-how">${how}</span></li>`
      );
    })
    .join("");
  $("pinResultSeed").textContent = `Seed ${g.seed.text}`;
  $("pinCopySeedLabel").textContent = "Copy seed";

  $("pinShareLabel").textContent = "Share replay";
  $("pinAgainLabel").textContent = g.shared ? "Play this seed" : "Play again";
  $("pinNewGameLabel").textContent = g.shared ? "Close replay" : "New game";

  resetSubmit();
  const ranked = !g.shared && Boolean(g.ticket) && !g.unranked;
  $("pinSubmitForm").classList.toggle("hidden", !ranked);
  const why = g.shared ? "" : g.unranked ?? (g.ticket ? "" : "This game is not scored for the leaderboard.");
  $("pinNotScored").textContent = why;
  $("pinNotScored").classList.toggle("hidden", !why);
  $("pinNameInput").value = getSettings().name ?? "";
  $("pinResult").classList.remove("hidden");
  hydrateIcons($("pinResult"));
  const autoplay = getSettings().auto_replay || g.shared;
  $("pinWatchBtn").classList.toggle("hidden", autoplay);
  if (autoplay) watchReplay(g);
  $("pinResultTitle").focus({ preventScroll: true });
  if (ranked) reportFinish(g);
}

/* ---- the replay ----
   Each round as it went: the map pointing, each wrong name when it came,
   the name, then the flag picked, after as long as each took. */

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

function pinScript(g) {
  const steps = [];
  const items = [];
  const s = scorePin(g.game, g.entries);
  g.entries.forEach((e, i) => {
    const target = g.game.countries[i];
    const name = COUNTRIES[target].name;
    const head = `Country ${i + 1} of ${g.entries.length}`;
    const wrongs = e.names.filter((x) => x.country !== target);
    const first = steps.length;
    const add = (step) => steps.push({ round: i, ...step });
    add({ kind: "point", ms: 0, hold: (wrongs[0]?.ms ?? e.nameMs) || 1200, label: `${head}: the map points.` });
    wrongs.forEach((w, n) =>
      add({ kind: "wrong", ms: w.ms, upto: n + 1, hold: (wrongs[n + 1]?.ms ?? e.nameMs) - w.ms, label: `${head}: not ${COUNTRIES[w.country].name}, at ${secs(w.ms)}.` })
    );
    add({
      kind: "named",
      ms: e.nameMs,
      upto: wrongs.length,
      hold: e.flagMs || 1200,
      label: e.nameEnd === "right" ? `${head}: ${name}, at ${secs(e.nameMs)}.` : `${head}: given up at ${secs(e.nameMs)}. It was ${name}.`,
    });
    const flagRight = e.flag === target;
    add({
      kind: "flag",
      ms: e.flagMs,
      upto: wrongs.length,
      hold: 2000,
      label:
        e.flag === NO_FLAG
          ? `${head}: the flag not known.`
          : `${head}: ${flagRight ? "the right flag" : `the flag of ${COUNTRIES[e.flag].name}`}, after ${secs(e.flagMs)}.`,
    });
    const r = s.rounds[i];
    items.push({
      text: name,
      mark: r.both ? "ok" : r.nameRight || r.flagRight ? "skip" : "bad",
      icon: r.both ? "check" : r.nameRight || r.flagRight ? "minus" : "close",
      step: first,
      label: `${head}, ${name}: name ${r.nameRight ? "right" : "given up"}, flag ${r.flagRight ? "right" : "missed"}`,
    });
  });
  let running = 0;
  const after = s.rounds.map((r) => (running += r.name + r.flag));
  return {
    steps,
    items,
    render(k) {
      const step = steps[k];
      const e = g.entries[step.round];
      const target = g.game.countries[step.round];
      const code = COUNTRIES[target].code;
      p.target = target;
      markTarget(code);
      $("pinMarker").classList.remove("hidden");
      Object.assign(view, targetView(code));
      applyView();
      const wrongs = e.names.filter((x) => x.country !== target).slice(0, step.upto ?? 0);
      const named = step.kind === "named" || step.kind === "flag";
      const lines = [];
      if (wrongs.length) lines.push(`Not ${wrongs.map((x) => COUNTRIES[x.country].name).join(", not ")}.`);
      if (named) lines.push(e.nameEnd === "right" ? `${COUNTRIES[target].name}.` : `Given up: ${COUNTRIES[target].name}.`);
      setFeedback(lines.join(" "), named ? (e.nameEnd === "right" ? "ok" : "bad") : wrongs.length ? "bad" : "");
      const flagStage = $("pinFlagStage");
      flagStage.classList.toggle("hidden", step.kind !== "flag");
      if (step.kind === "flag") {
        $("pinFlagPrompt").innerHTML = `The flag of <strong>${escapeHtml(COUNTRIES[target].name)}</strong>.`;
        $("pinFilters").innerHTML = "";
        $("pinFlagCount").textContent = "";
        $("pinFlags").innerHTML =
          `<div class="pin-answer${e.flag === target ? "" : " wrong"}"><img src="${flagUrl(target)}" alt="Flag of ${escapeHtml(COUNTRIES[target].name)}"><span>${
            e.flag === target ? "Picked, right" : e.flag === NO_FLAG ? "Not known" : "The right one"
          }</span></div>` +
          (e.flag !== NO_FLAG && e.flag !== target
            ? `<div class="pin-answer wrong"><img src="${flagUrl(e.flag)}" alt="Flag of ${escapeHtml(COUNTRIES[e.flag].name)}"><span>Picked: ${escapeHtml(COUNTRIES[e.flag].name)}</span></div>`
            : "");
      }
      const done = step.kind === "flag" ? step.round + 1 : step.round;
      const both = s.rounds.slice(0, done).filter((r) => r.both).length;
      const points = (done ? after[done - 1] : 0) + (k === steps.length - 1 ? s.bonus : 0);
      const n = g.entries.length;
      $("pinTurn").textContent = `Country ${step.round + 1} of ${n}`;
      $("pinScore").textContent = g.shared ? `${both} named and flagged` : `${fmt(points)} points`;
      $("pinTime").textContent = clock(step.ms);
      $("pinProgress").style.width = `${Math.round((done / n) * 100)}%`;
    },
  };
}

let player = null;
const rankedId = (record) => (record.ticket && !record.unranked && !record.shared ? record.ticket.gameId : null);

function watchReplay(g) {
  buildMap();
  $("pinWatchBtn").classList.add("hidden");
  $("pinMapWrap").classList.remove("hidden");
  $("pinReplay").classList.remove("hidden");
  player.load(pinScript(g), { autoplay: true });
}

// A shared game, from a link: { seed, game_, entries }.
export function watchPin(record) {
  stop();
  buildMap();
  p = { seed: record.seed, game: record.game_, entries: record.entries, ticket: null, unranked: null, shared: true, verified: record.verified, turn: 0, phase: "over" };
  showPanel("pin");
  $("pinSeedChip").textContent = record.seed.text;
  $("pinNameStage").classList.add("hidden");
  finish();
}

async function reportFinish(record) {
  try {
    record.server = await api.finish(record.ticket.gameId, packPinLog(record.entries));
    if (p !== record) return;
    const local = scorePin(record.game, record.entries).score;
    if (record.server.score !== local) console.warn("server scored", record.server.score, "page scored", local);
    const s = getSettings();
    if (s.auto_submit && s.name) submit(s.name);
  } catch (err) {
    if (p !== record || err.code === "offline") return;
    $("pinSubmitForm").classList.add("hidden");
    $("pinNotScored").textContent = err.message || "This game could not be scored.";
    $("pinNotScored").classList.remove("hidden");
  }
}

function resetSubmit() {
  $("pinSubmitMsg").textContent = "";
  $("pinSubmitBtn").disabled = false;
  $("pinSubmitted").classList.add("hidden");
}

async function submit(name) {
  const record = p;
  if (!record?.ticket || record.submitted) return;
  $("pinSubmitBtn").disabled = true;
  $("pinSubmitMsg").textContent = "";
  try {
    const r = await api.submit(record.ticket.gameId, packPinLog(record.entries), name);
    record.submitted = true;
    saveSettings({ name: r.name });
    if (p !== record) return;
    $("pinSubmitForm").classList.add("hidden");
    $("pinSubmittedText").textContent =
      `Added as ${r.name}: ${fmt(r.score)} points, ${r.correct} named and flagged. ` +
      `Best ${fmt(r.best_score)}, number ${r.rank}. ` +
      `Total ${fmt(r.total)} over ${plural(r.games, "game")}, number ${r.total_rank}.`;
    $("pinSubmitted").classList.remove("hidden");
  } catch (err) {
    if (p !== record) return;
    $("pinSubmitBtn").disabled = false;
    $("pinSubmitMsg").textContent =
      err.code === "offline" ? "Adding a game needs a connection. Try again once you are online." : err.message || "That did not go through.";
    if (["already_submitted", "implausible", "pasted_seed", "expired", "not_yours", "mismatch"].includes(err.code)) {
      $("pinSubmitBtn").disabled = true;
    }
  }
}

/* ---- wiring ---- */

let suggest = null;

export function initPinpoint() {
  loadSetup();
  $("pinRegionPick").innerHTML = REGIONS.map(
    (r) => `<button class="mode-btn" type="button" role="radio" aria-checked="false" data-region="${r.id}">${r.label}</button>`
  ).join("");
  $("pinCountPick").innerHTML = COUNT_PRESETS.map(
    (n) => `<button class="mode-btn" type="button" role="radio" aria-checked="false" data-count="${n}">${n}</button>`
  ).join("");
  syncSetup();

  $("pinRegionPick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-region]");
    if (!btn) return;
    setup.region = btn.dataset.region;
    syncSetup();
  });
  $("pinCountPick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-count]");
    if (!btn || btn.disabled) return;
    setup.count = Number(btn.dataset.count);
    syncSetup();
  });
  $("pinSeedInput").addEventListener("input", () => {
    const parsed = parsePinSeed($("pinSeedInput").value, setup);
    if (parsed?.seed && !parsed.bare) {
      setup.region = parsed.seed.region;
      if (COUNT_PRESETS.includes(parsed.seed.count)) setup.count = parsed.seed.count;
    }
    syncSetup();
  });
  $("pinSeedInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") start();
  });
  $("pinSeedClear").addEventListener("click", () => {
    $("pinSeedInput").value = "";
    syncSeedNote();
    $("pinSeedInput").focus();
  });
  $("pinStartBtn").addEventListener("click", () => start());

  suggest = attachSuggest($("pinInput"), $("pinSuggest"), {
    onPick: (country) => guessName(country),
    enabled: () => p?.phase === "name",
  });
  $("pinNameForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const active = suggest.active();
    if (active >= 0) return guessName(active);
    const text = $("pinInput").value.trim();
    if (text) guessName(matchAnswer(text), text);
  });
  $("pinFilters").addEventListener("click", onFilter);
  $("pinFlags").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tile]");
    if (btn && p?.tiles) pickFlag(p.tiles[Number(btn.dataset.tile)]);
  });
  $("pinGiveUpBtn").addEventListener("click", () => {
    if (p?.phase === "name") giveUpName();
    else if (p?.phase === "flag") pickFlag(NO_FLAG);
  });
  $("pinNextBtn").addEventListener("click", next);
  $("pinQuitBtn").addEventListener("click", onQuit);
  $("pinZoomIn").addEventListener("click", () => zoomAbout(0.6));
  $("pinZoomOut").addEventListener("click", () => zoomAbout(1 / 0.6));
  $("pinRecenter").addEventListener("click", () => {
    if (p?.target !== undefined) animateTo(targetView(COUNTRIES[p.target].code), 600);
  });
  $("pinSeedChip").addEventListener("click", async () => {
    const text = $("pinSeedChip").textContent;
    if (text && (await copyText(text))) {
      $("pinSeedChip").textContent = "Copied";
      setTimeout(() => ($("pinSeedChip").textContent = text), 1200);
    }
  });
  $("pinCopySeedBtn").addEventListener("click", async () => {
    if (p) $("pinCopySeedLabel").textContent = (await copyText(p.seed.text)) ? "Copied" : "Copy failed";
  });
  $("pinSubmitForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("pinNameInput").value.trim();
    if (!name) {
      $("pinSubmitMsg").textContent = "Enter a name.";
      $("pinNameInput").focus();
      return;
    }
    submit(name);
  });
  $("pinAgainBtn").addEventListener("click", () => {
    if (p?.shared) {
      const seed = p.seed.text;
      clearReplayParams();
      $("pinSeedInput").value = seed;
      $("pinSeedInput").dispatchEvent(new Event("input"));
      start();
      return;
    }
    $("pinSeedInput").value = "";
    syncSeedNote();
    start({ fresh: true });
  });
  $("pinNewGameBtn").addEventListener("click", () => {
    if (p?.shared) clearReplayParams();
    stop();
    p = null;
    backToSetup();
  });
  player = new ReplayPlayer($("pinReplay"));
  $("pinWatchBtn").addEventListener("click", () => {
    if (p) watchReplay(p);
  });
  $("pinShareBtn").addEventListener("click", () => {
    if (!p) return;
    shareReplay({ game: "pinpoint", seed: p.seed.text, log: packPinLog(p.entries), mode: null, game_id: rankedId(p) }, $("pinShareLabel"), {
      text: `Watch this game of Pinpoint, seed ${p.seed.text}.`,
    });
  });
  window.addEventListener("resize", () => {
    if (p && !$("pin").classList.contains("hidden")) applyView();
  });
}
