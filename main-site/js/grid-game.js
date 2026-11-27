// Flag Grid on screen: the new-game screen's grid side, the board, the
// picker that names a cell's flag, and the end of a grid with its own
// leaderboard. The rules and the score are js/grid.js's, which the API
// uses too.

import { COUNTRIES } from "./countries.js";
import {
  CELLS,
  GRID_SIZE,
  LIVES,
  applyGuess,
  buildGrid,
  newPlay as freshPlay,
  cellLabel,
  cellPoints,
  gridSeedFromText,
  judge,
  newGridSeed,
  newPlay,
  packGridLog,
  parseGridSeed,
  playOver,
  scoreGrid,
} from "./grid.js";
import { flagUrl, matchAnswer, normaliseName } from "./quiz.js";
import { api } from "./api.js";
import { showPanel, backToSetup, unrankedReason, clearReplayParams } from "./game.js";
import { ReplayPlayer } from "./replay-kit.js";
import { shareReplay, sharedScoreText } from "./share.js";
import { getSettings, saveSettings } from "./settings.js";
import { copyText, escapeHtml, hydrateIcons, openModal, closeModal, store } from "./ui.js";

const $ = (id) => document.getElementById(id);
const ARM_MS = 3000;
const SHOW_FLAGS_STORAGE = "flagsmatch.pickFlags";
const PASTED = "A grid on a pasted seed is not scored for the leaderboard, since its answers could have been seen before.";

// Every country, by name, for the picker; with its names normalised once.
const BY_NAME = COUNTRIES.map((c, i) => ({
  index: i,
  name: c.name,
  key: normaliseName(c.name),
  aliases: c.aliases.map(normaliseName).filter((a) => a.length >= 2),
})).sort((a, b) => a.name.localeCompare(b.name, "en"));

let g = null; // the grid being played, or the one whose end is showing
let starting = false;

const fmt = (n) => n.toLocaleString("en");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function clock(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ---- the new-game screen ---- */

function syncSeedNote() {
  const parsed = parseGridSeed($("gridSeedInput").value);
  const note = $("gridSeedNote");
  note.classList.toggle("error", Boolean(parsed?.error));
  note.textContent = !parsed
    ? "Leave it empty for a new grid, or paste a grid seed to play that grid again."
    : parsed.error
      ? "That is not a grid seed. A grid seed looks like FG-BXK4-M9TR."
      : "Plays that grid. A grid on a pasted seed is not scored for the leaderboard.";
}

function shake(el) {
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
  el.focus();
}

async function startGrid({ fresh = false } = {}) {
  if (starting) return;
  const parsed = fresh ? null : parseGridSeed($("gridSeedInput").value);
  if (parsed?.error) {
    shake($("gridSeedInput"));
    return;
  }
  starting = true;
  $("gridStartBtn").disabled = true;
  let seed = parsed?.seed ?? null;
  let ticket = null;
  let unranked = seed ? PASTED : null;
  try {
    if (!seed) {
      $("gridStartNote").textContent = "Starting.";
      if (navigator.onLine === false) {
        unranked = unrankedReason({ code: "offline" });
      } else {
        try {
          const t = await api.start({ mode: "grid" });
          seed = gridSeedFromText(t.seed);
          if (seed) ticket = { gameId: t.game_id };
        } catch (err) {
          unranked = unrankedReason(err);
        }
      }
      if (!seed) {
        seed = newGridSeed();
        unranked ??= unrankedReason(null);
      }
    }
  } finally {
    starting = false;
    $("gridStartBtn").disabled = false;
    $("gridStartNote").textContent = "";
  }
  begin({ seed, ticket, unranked });
}

/* ---- playing ---- */

function begin({ seed, ticket, unranked }) {
  stop();
  const now = performance.now();
  g = { seed, grid: buildGrid(seed), play: newPlay(), ticket, unranked, startedAt: now, lastAt: now, over: null, flash: null };
  showPanel("grid");
  $("gridResult").classList.add("hidden");
  $("gridReplay").classList.add("hidden");
  $("gridLive").classList.remove("hidden");
  $("gridFeedback").textContent = "Pick a cell to name a flag for it.";
  $("gridFeedback").removeAttribute("data-tone");
  $("gridSeedChip").textContent = seed.text;
  disarm();
  g.timer = setInterval(syncHud, 1000);
  syncHud();
  drawBoard();
}

function stop() {
  if (g) clearInterval(g.timer);
  player?.stop();
  if (g) g.view = null;
  closeModal("pickModal");
}

// The play on the board: the game's own, or where a replay has got to.
const shownPlay = () => g.view ?? g.play;
const shownOver = () => (g.view ? g.viewOver : g.over);

function syncHud() {
  if (!g) return;
  const play = shownPlay();
  const lives = play.lives;
  $("gridLives").innerHTML =
    Array.from({ length: LIVES }, (_, i) => `<span class="life ${i < lives ? "" : "lost"}" data-icon="heartFilled"></span>`).join("") +
    `<span class="visually-hidden">${plural(lives, "life")} left</span>`;
  hydrateIcons($("gridLives"));
  const ms = g.over ? play.events.reduce((t, e) => t + e.ms, 0) : performance.now() - g.startedAt;
  $("gridTime").textContent = clock(ms);
  // A shared replay shows cells, not points: a link proves nothing.
  const s = scoreGrid(g.grid, play);
  $("gridScore").textContent = g.shared ? `${s.right} of ${CELLS} cells` : `${fmt(s.cells)} points`;
}

function drawBoard() {
  const grid = g.grid;
  const play = shownPlay();
  const over = shownOver();
  const head = (cat, axis) => `<div class="fg-head ${axis}"><span>${escapeHtml(cat.label)}</span></div>`;
  let html = `<div class="fg-corner" aria-hidden="true"></div>`;
  html += grid.cols.map((c) => head(c, "col")).join("");
  for (let r = 0; r < GRID_SIZE; r++) {
    html += head(grid.rows[r], "row");
    for (let c = 0; c < GRID_SIZE; c++) {
      const cell = r * GRID_SIZE + c;
      const country = play.filled[cell];
      const fits = grid.cells[cell].length;
      const label = cellLabel(grid, cell);
      let inner;
      let state;
      if (country >= 0) {
        state = "filled";
        inner =
          `<span class="fg-check" data-icon="check"></span>` +
          `<img class="fg-flag" src="${flagUrl(country)}" alt="" draggable="false">` +
          `<span class="fg-name">${escapeHtml(COUNTRIES[country].name)}</span>`;
      } else if (over) {
        state = "missed";
        inner = `<span class="fg-fits">${plural(fits, "flag")} fit</span>`;
      } else {
        state = "empty";
        inner = `<span class="fg-plus" data-icon="plus"></span>`;
      }
      const misses = play.tried[cell].size;
      const aria =
        country >= 0
          ? `${label}: ${COUNTRIES[country].name}`
          : over
            ? `${label}: empty. ${plural(fits, "flag")} fit; show them`
            : `${label}: empty${misses ? `, ${misses} wrong ${misses === 1 ? "guess" : "guesses"}` : ""}. Name a flag`;
      const disabled = !over && country >= 0 ? " disabled" : "";
      const flash = g.flash?.cell === cell ? ` flash-${g.flash.tone}` : "";
      html +=
        `<button class="fg-cell ${state}${flash}" type="button" data-cell="${cell}" aria-label="${escapeHtml(aria)}"${disabled}>` +
        inner +
        (misses && country < 0 ? `<span class="fg-misses" aria-hidden="true">${"&times;".repeat(misses)}</span>` : "") +
        `</button>`;
    }
  }
  $("gridBoard").innerHTML = html;
  hydrateIcons($("gridBoard"));
  g.flash = null;
}

function onBoardClick(e) {
  const btn = e.target.closest("[data-cell]");
  if (!btn || !g) return;
  const cell = Number(btn.dataset.cell);
  if (g.over) showAnswers(cell);
  else if (g.play.filled[cell] < 0) openPicker(cell);
}

function setFeedback(text, tone = "") {
  const el = $("gridFeedback");
  el.textContent = text;
  if (tone) el.dataset.tone = tone;
  else el.removeAttribute("data-tone");
}

// A guess from the picker: a country's index, or -1 for none.
function guess(country) {
  if (!g || g.over || picker.cell === null) return;
  const cell = picker.cell;
  const verdict = judge(g.grid, g.play, cell, country);
  const name = COUNTRIES[country]?.name;
  if (verdict === "unknown") return pickMsg("That is not a country in the game.");
  if (verdict === "used") return pickMsg(`${name} is already in the grid. Each flag fills one cell.`);
  if (verdict === "again") return pickMsg(`${name} was already tried here.`);
  if (verdict === "filled") return closeModal("pickModal");

  const now = performance.now();
  applyGuess(g.grid, g.play, cell, country, now - g.lastAt);
  g.lastAt = now;
  closeModal("pickModal");
  picker.cell = null;
  g.flash = { cell, tone: verdict === "right" ? "ok" : "bad" };
  if (verdict === "right") {
    const fits = g.grid.cells[cell].length;
    setFeedback(`${name} fits. ${fmt(cellPoints(g.grid, cell))} points, since ${plural(fits, "flag")} fit${fits === 1 ? "s" : ""} that cell.`, "ok");
  } else {
    const left = g.play.lives;
    setFeedback(`${name} does not fit ${cellLabel(g.grid, cell)}. ${left ? `${plural(left, "life")} left.` : "No lives left."}`, "bad");
  }
  drawBoard();
  syncHud();
  if (playOver(g.play)) finish(g.play.lives > 0 ? "full" : "lives");
}

/* ---- the picker ----
   Every country is listed whatever the cell, so the list gives nothing
   away: it only saves typing and spelling. */

const picker = { cell: null, items: [], active: -1 };

function showFlagsPref() {
  return store.get(SHOW_FLAGS_STORAGE) === "1";
}

function openPicker(cell) {
  picker.cell = cell;
  $("pickTitle").textContent = cellLabel(g.grid, cell);
  $("pickInput").value = "";
  $("pickShowFlags").checked = showFlagsPref();
  pickMsg("");
  renderPicker();
  openModal("pickModal");
  $("pickInput").focus();
}

function pickMsg(text) {
  $("pickMsg").textContent = text;
}

function renderPicker() {
  const q = normaliseName($("pickInput").value);
  const used = new Set(g ? g.play.filled.filter((c) => c >= 0) : []);
  const tried = g && picker.cell !== null ? g.play.tried[picker.cell] : new Set();
  picker.items = q ? BY_NAME.filter((c) => c.key.includes(q) || c.aliases.some((a) => a.startsWith(q))) : BY_NAME;
  picker.active = q && picker.items.length ? 0 : -1;
  const flags = $("pickShowFlags").checked;
  const list = $("pickList");
  list.classList.toggle("with-flags", flags);
  list.innerHTML = picker.items.length
    ? picker.items
        .map((c, i) => {
          const note = used.has(c.index) ? "in the grid" : tried.has(c.index) ? "tried here" : "";
          return (
            `<li id="pick-${c.index}" class="pick-item${note ? " dim" : ""}" role="option" aria-selected="${i === picker.active}" data-country="${c.index}">` +
            (flags ? `<img src="${flagUrl(c.index)}" alt="" loading="lazy" draggable="false">` : "") +
            `<span class="pick-name">${escapeHtml(c.name)}</span>` +
            (note ? `<span class="pick-note">${note}</span>` : "") +
            `</li>`
          );
        })
        .join("")
    : `<li class="pick-empty">No country by that name.</li>`;
  syncActive();
}

function syncActive() {
  const input = $("pickInput");
  $("pickList")
    .querySelectorAll("[role=option]")
    .forEach((el, i) => el.setAttribute("aria-selected", String(i === picker.active)));
  const active = picker.items[picker.active];
  if (active) {
    input.setAttribute("aria-activedescendant", `pick-${active.index}`);
    document.getElementById(`pick-${active.index}`)?.scrollIntoView({ block: "nearest" });
  } else {
    input.removeAttribute("aria-activedescendant");
  }
}

function onPickKey(e) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!picker.items.length) return;
    const step = e.key === "ArrowDown" ? 1 : -1;
    picker.active = (picker.active + step + picker.items.length) % picker.items.length;
    syncActive();
  }
}

function onPickSubmit(e) {
  e.preventDefault();
  const active = picker.items[picker.active];
  if (active) return guess(active.index);
  const text = $("pickInput").value.trim();
  if (!text) return;
  guess(matchAnswer(text));
}

/* ---- giving up and quitting ---- */

let armed = null; // { which, timer }

function disarm() {
  if (armed) clearTimeout(armed.timer);
  armed = null;
  $("gridGiveUpBtn").classList.remove("armed");
  $("gridQuitBtn").classList.remove("armed");
  $("gridGiveUpLabel").textContent = "Give up";
  $("gridQuitLabel").textContent = "Quit";
}

function arm(which, button, label, text) {
  if (armed?.which === which) {
    disarm();
    return true;
  }
  disarm();
  button.classList.add("armed");
  label.textContent = text;
  armed = { which, timer: setTimeout(disarm, ARM_MS) };
  return false;
}

/* ---- the end ---- */

function finish(how) {
  if (!g || (g.over && !g.shared)) return;
  g.over = how;
  clearInterval(g.timer);
  closeModal("pickModal");
  disarm();
  $("gridLive").classList.add("hidden");
  drawBoard();
  syncHud();

  const s = scoreGrid(g.grid, g.play);
  $("gridResultTitle").textContent = g.shared ? `A shared grid: ${s.right} of ${CELLS} cells` : `${s.right} of ${CELLS} cells`;
  $("gridResultReason").textContent =
    how === "full"
      ? `A full grid in ${clock(s.ms)}, with ${plural(s.lives, "life")} left.`
      : how === "lives"
        ? `Out of lives after ${clock(s.ms)}.`
        : `Given up after ${clock(s.ms)}.`;
  const parts = [`${fmt(s.cells)} for the cells`];
  if (s.speed) parts.push(`${fmt(s.speed)} for speed`);
  if (s.bonus) parts.push(`${fmt(s.bonus)} for a full grid and the lives left`);
  $("gridResultScore").textContent = g.shared
    ? sharedScoreText(g.verified)
    : `${fmt(s.score)} points: ${parts.join(", ")}.`;
  setFeedback("");
  $("gridResultSeed").textContent = `Seed ${g.seed.text}`;
  $("gridCopySeedLabel").textContent = "Copy seed";

  $("gridShareLabel").textContent = "Share replay";
  $("gridAgainLabel").textContent = g.shared ? "Play this seed" : "New grid";
  $("gridNewGameLabel").textContent = g.shared ? "Close replay" : "New game";

  resetSubmit();
  const ranked = !g.shared && Boolean(g.ticket) && !g.unranked;
  $("gridSubmitForm").classList.toggle("hidden", !ranked);
  const why = g.shared ? "" : g.unranked ?? (g.ticket ? "" : "This grid is not scored for the leaderboard.");
  $("gridNotScored").textContent = why;
  $("gridNotScored").classList.toggle("hidden", !why);
  $("gridNameInput").value = getSettings().name ?? "";

  $("gridResult").classList.remove("hidden");
  hydrateIcons($("gridResult"));
  const autoplay = getSettings().auto_replay || g.shared;
  $("gridReplay").classList.toggle("hidden", !autoplay);
  $("gridWatchBtn").classList.toggle("hidden", autoplay);
  player.load(gridScript(g), { autoplay });
  $("gridResultTitle").focus({ preventScroll: true });
  if (ranked) reportFinish(g);
}

/* ---- the replay ----
   Step 0 is the empty grid; step i is the grid after the i-th guess that
   counted, arriving after as long as that guess took. */

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

function gridScript(record) {
  const events = record.play.events;
  const steps = [{ hold: events[0]?.ms ?? 1500, label: "The grid, before the first guess." }];
  const items = [];
  const partial = freshPlay();
  events.forEach((e, i) => {
    const verdict = applyGuess(record.grid, partial, e.cell, e.country, e.ms);
    const name = COUNTRIES[e.country].name;
    const where = cellLabel(record.grid, e.cell);
    const right = verdict === "right";
    const text = `${name} for ${where}: ${right ? "it fits" : "it does not fit"}, after ${secs(e.ms)}.`;
    steps.push({ hold: events[i + 1]?.ms ?? 1500, label: text });
    items.push({ text: name, mark: right ? "ok" : "bad", icon: right ? "check" : "close", step: i + 1, label: text });
  });
  return {
    steps,
    items,
    render(k) {
      const play = freshPlay();
      for (const e of events.slice(0, k)) applyGuess(record.grid, play, e.cell, e.country, e.ms);
      g.view = play;
      g.viewOver = k === events.length ? record.over : null;
      const last = events[k - 1];
      g.flash = last ? { cell: last.cell, tone: play.filled[last.cell] === last.country ? "ok" : "bad" } : null;
      drawBoard();
      syncHud();
    },
  };
}

let player = null;
const rankedId = (record) => (record.ticket && !record.unranked && !record.shared ? record.ticket.gameId : null);

// A shared grid, from a link: { seed, grid, play }.
export function watchGrid(record) {
  stop();
  g = { seed: record.seed, grid: record.grid, play: record.play, ticket: null, unranked: null, shared: true, verified: record.verified, over: null, view: null };
  showPanel("grid");
  $("gridSeedChip").textContent = record.seed.text;
  $("gridFeedback").textContent = "";
  finish(record.play.lives <= 0 ? "lives" : record.play.filled.every((c) => c >= 0) ? "full" : "gave up");
}

async function reportFinish(record) {
  try {
    record.server = await api.finish(record.ticket.gameId, packGridLog(record.play.events));
    if (g !== record) return;
    const local = scoreGrid(record.grid, record.play).score;
    if (record.server.score !== local) console.warn("server scored", record.server.score, "page scored", local);
    const s = getSettings();
    if (s.auto_submit && s.name) submit(s.name);
  } catch (err) {
    if (g !== record || err.code === "offline") return;
    $("gridSubmitForm").classList.add("hidden");
    $("gridNotScored").textContent = err.message || "This grid could not be scored.";
    $("gridNotScored").classList.remove("hidden");
  }
}

function resetSubmit() {
  $("gridSubmitMsg").textContent = "";
  $("gridSubmitBtn").disabled = false;
  $("gridSubmitted").classList.add("hidden");
}

async function submit(name) {
  const record = g;
  if (!record?.ticket || record.submitted) return;
  $("gridSubmitBtn").disabled = true;
  $("gridSubmitMsg").textContent = "";
  try {
    const r = await api.submit(record.ticket.gameId, packGridLog(record.play.events), name);
    record.submitted = true;
    saveSettings({ name: r.name });
    if (g !== record) return;
    $("gridSubmitForm").classList.add("hidden");
    $("gridSubmittedText").textContent =
      `Added as ${r.name}: ${fmt(r.score)} points, ${r.correct} of ${CELLS} cells. ` +
      `Best grid ${fmt(r.best_score)}, number ${r.rank}. ` +
      `Total ${fmt(r.total)} over ${plural(r.games, "grid")}, number ${r.total_rank}.`;
    $("gridSubmitted").classList.remove("hidden");
  } catch (err) {
    if (g !== record) return;
    $("gridSubmitBtn").disabled = false;
    $("gridSubmitMsg").textContent =
      err.code === "offline" ? "Adding a grid needs a connection. Try again once you are online." : err.message || "That did not go through.";
    if (["already_submitted", "implausible", "pasted_seed", "expired", "not_yours", "mismatch"].includes(err.code)) {
      $("gridSubmitBtn").disabled = true;
    }
  }
}

// Every flag that fits a cell, once the grid is over.
function showAnswers(cell) {
  const fits = g.grid.cells[cell];
  const mine = g.play.filled[cell];
  $("answersTitle").textContent = cellLabel(g.grid, cell);
  $("answersNote").textContent =
    `${plural(fits.length, "flag")} fit${fits.length === 1 ? "s" : ""}, so the cell was worth ${fmt(cellPoints(g.grid, cell))} points.` +
    (mine >= 0 ? ` You named ${COUNTRIES[mine].name}.` : "");
  $("answersList").innerHTML = [...fits]
    .sort((a, b) => COUNTRIES[a].name.localeCompare(COUNTRIES[b].name, "en"))
    .map(
      (i) =>
        `<li class="pick-item${i === mine ? " mine" : ""}"><img src="${flagUrl(i)}" alt="" loading="lazy" draggable="false">` +
        `<span class="pick-name">${escapeHtml(COUNTRIES[i].name)}</span>${i === mine ? `<span class="pick-note">yours</span>` : ""}</li>`
    )
    .join("");
  openModal("answersModal");
}

/* ---- wiring ---- */

export function initGrid() {
  syncSeedNote();
  $("gridSeedInput").addEventListener("input", syncSeedNote);
  $("gridSeedInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") startGrid();
  });
  $("gridSeedClear").addEventListener("click", () => {
    $("gridSeedInput").value = "";
    syncSeedNote();
    $("gridSeedInput").focus();
  });
  $("gridStartBtn").addEventListener("click", () => startGrid());

  $("gridBoard").addEventListener("click", onBoardClick);
  $("pickInput").addEventListener("input", () => {
    pickMsg("");
    renderPicker();
  });
  $("pickInput").addEventListener("keydown", onPickKey);
  $("pickForm").addEventListener("submit", onPickSubmit);
  $("pickList").addEventListener("click", (e) => {
    const item = e.target.closest("[data-country]");
    if (item) guess(Number(item.dataset.country));
  });
  $("pickShowFlags").addEventListener("change", (e) => {
    store.set(SHOW_FLAGS_STORAGE, e.target.checked ? "1" : "0");
    renderPicker();
  });

  $("gridGiveUpBtn").addEventListener("click", () => {
    if (arm("giveup", $("gridGiveUpBtn"), $("gridGiveUpLabel"), "Press again to give up")) finish("gave up");
  });
  $("gridQuitBtn").addEventListener("click", () => {
    if (!arm("quit", $("gridQuitBtn"), $("gridQuitLabel"), "Press again to quit")) return;
    stop();
    g = null;
    backToSetup();
  });
  $("gridSeedChip").addEventListener("click", async () => {
    const text = $("gridSeedChip").textContent;
    if (text && (await copyText(text))) {
      $("gridSeedChip").textContent = "Copied";
      setTimeout(() => ($("gridSeedChip").textContent = text), 1200);
    }
  });
  $("gridCopySeedBtn").addEventListener("click", async () => {
    if (g) $("gridCopySeedLabel").textContent = (await copyText(g.seed.text)) ? "Copied" : "Copy failed";
  });
  $("gridSubmitForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("gridNameInput").value.trim();
    if (!name) {
      $("gridSubmitMsg").textContent = "Enter a name.";
      $("gridNameInput").focus();
      return;
    }
    submit(name);
  });
  $("gridAgainBtn").addEventListener("click", () => {
    if (g?.shared) {
      // The grid that was watched, as a pasted seed: not scored.
      const seed = g.seed.text;
      clearReplayParams();
      $("gridSeedInput").value = seed;
      syncSeedNote();
      startGrid();
      return;
    }
    $("gridSeedInput").value = "";
    syncSeedNote();
    startGrid({ fresh: true });
  });
  $("gridNewGameBtn").addEventListener("click", () => {
    if (g?.shared) clearReplayParams();
    stop();
    g = null;
    backToSetup();
  });
  player = new ReplayPlayer($("gridReplay"));
  $("gridWatchBtn").addEventListener("click", () => {
    if (!g) return;
    $("gridWatchBtn").classList.add("hidden");
    $("gridReplay").classList.remove("hidden");
    player.load(gridScript(g), { autoplay: true });
  });
  $("gridShareBtn").addEventListener("click", () => {
    if (!g) return;
    shareReplay({ game: "grid", seed: g.seed.text, log: packGridLog(g.play.events), mode: null, game_id: rankedId(g) }, $("gridShareLabel"), {
      text: `Watch this Flag Grid, seed ${g.seed.text}.`,
    });
  });
}
