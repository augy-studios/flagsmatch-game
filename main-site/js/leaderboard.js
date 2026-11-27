// The leaderboard page: a board for each game, each with its best score and
// its total points, one row per name, and how each game's points work.
// /leaderboard?game=grid&board=total opens on that board.

import { initShell, finishShell } from "./shell.js";
import { api } from "./api.js";
import { escapeHtml, openModal, store } from "./ui.js";
import { MODE_LABELS, difficultyById, regionById } from "./rules.js";

const $ = (id) => document.getElementById(id);
const STORAGE = "flagsmatch.board";
const fmt = (n) => n.toLocaleString("en");

// "Europe, Hard, 15/20", and the way it was played when not alone.
function describeClassic(e) {
  const parts = [regionById(e.region)?.label, difficultyById(e.difficulty)?.label, `${e.correct}/${e.count}`];
  if (e.mode && e.mode !== "solo") parts.push(MODE_LABELS[e.mode]);
  return parts.filter(Boolean).join(", ");
}

const total = {
  head: ["#", "Name", "Total", "Games"],
  row: (e) => [e.rank, e.name, fmt(e.total), e.games],
};

const GAMES = {
  classic: {
    api: { best: "best", total: "total" },
    best: { head: ["#", "Name", "Score", "Game"], row: (e) => [e.rank, e.name, fmt(e.score), describeClassic(e)], about: "Each name's single best game." },
    total: { ...total, about: "Every game added under a name, scores added up." },
  },
  grid: {
    api: { best: "grid_best", total: "grid_total" },
    best: { head: ["#", "Name", "Score", "Cells"], row: (e) => [e.rank, e.name, fmt(e.score), `${e.correct}/${e.count}`], about: "Each name's single best grid." },
    total: { head: ["#", "Name", "Total", "Grids"], row: total.row, about: "Every grid added under a name, scores added up." },
  },
  peek: {
    api: { best: "peek_best", total: "peek_total" },
    best: {
      head: ["#", "Name", "Score", "Game"],
      row: (e) => [e.rank, e.name, fmt(e.score), [regionById(e.region)?.label, `${e.correct}/${e.count}`].filter(Boolean).join(", ")],
      about: "Each name's single best game of Flag Peek.",
    },
    total: { ...total, about: "Every Flag Peek game added under a name, scores added up." },
  },
  pinpoint: {
    api: { best: "pinpoint_best", total: "pinpoint_total" },
    best: {
      head: ["#", "Name", "Score", "Game"],
      row: (e) => [e.rank, e.name, fmt(e.score), [regionById(e.region)?.label, `${e.correct}/${e.count}`].filter(Boolean).join(", ")],
      about: "Each name's single best game of Pinpoint.",
    },
    total: { ...total, about: "Every Pinpoint game added under a name, scores added up." },
  },
};

const state = { game: "classic", board: "best" };
let loading = 0;

function readState() {
  const saved = store.getJSON(STORAGE) ?? {};
  const params = new URLSearchParams(location.search);
  const game = params.get("game") ?? saved.game;
  const board = params.get("board") ?? saved.board;
  if (GAMES[game]) state.game = game;
  if (board === "best" || board === "total") state.board = board;
}

function syncTabs() {
  const mark = (container, attr, value) =>
    $(container)
      .querySelectorAll(`[${attr}]`)
      .forEach((el) => {
        const on = el.getAttribute(attr) === value;
        el.classList.toggle("active", on);
        el.setAttribute("aria-selected", String(on));
      });
  mark("gameTabs", "data-game", state.game);
  mark("boardTabs", "data-board", state.board);
  store.set(STORAGE, state);
  const params = new URLSearchParams(location.search);
  params.set("game", state.game);
  params.set("board", state.board);
  history.replaceState(null, "", `${location.pathname}?${params}`);
}

async function load() {
  const body = $("boardBody");
  const game = GAMES[state.game];
  const spec = game[state.board];
  const ticket = ++loading;
  body.setAttribute("aria-busy", "true");
  $("boardNote").textContent = spec.about;

  try {
    const data = await api.leaderboard(game.api[state.board]);
    if (ticket !== loading) return;
    const entries = data.entries ?? [];
    body.innerHTML = entries.length
      ? `<table class="board-table">
          <thead><tr>${spec.head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>
          <tbody>${entries
            .map(
              (e) =>
                `<tr class="${e.rank <= 3 ? `top top-${e.rank}` : ""}">${spec
                  .row(e)
                  .map((v, i) => (i === 0 ? `<td><span class="rank">${escapeHtml(v)}</span></td>` : `<td>${escapeHtml(v)}</td>`))
                  .join("")}</tr>`
            )
            .join("")}</tbody>
        </table>`
      : `<p class="board-empty">No scores yet. Finish a game and add yours.</p>`;
  } catch (err) {
    if (ticket !== loading) return;
    body.innerHTML = `<p class="board-empty">${
      err.code === "offline"
        ? "The leaderboard needs a connection."
        : err.code === "not_configured"
          ? "The leaderboard is not set up yet."
          : "The leaderboard did not load. Try again in a moment."
    }</p>`;
  } finally {
    if (ticket === loading) body.removeAttribute("aria-busy");
  }
}

function showPoints(game) {
  document.querySelectorAll("#pointsTabs [data-game]").forEach((el) => {
    const on = el.dataset.game === game;
    el.classList.toggle("active", on);
    el.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll("[data-points]").forEach((el) => el.classList.toggle("hidden", el.dataset.points !== game));
}

function boot() {
  initShell();
  readState();
  syncTabs();
  load();

  $("gameTabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-game]");
    if (!tab || tab.dataset.game === state.game) return;
    state.game = tab.dataset.game;
    syncTabs();
    load();
  });
  $("boardTabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-board]");
    if (!tab || tab.dataset.board === state.board) return;
    state.board = tab.dataset.board;
    syncTabs();
    load();
  });
  $("pointsBtn").addEventListener("click", () => {
    showPoints(state.game);
    openModal("pointsModal");
  });
  $("pointsTabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-game]");
    if (tab) showPoints(tab.dataset.game);
  });
  finishShell();
}

boot();
