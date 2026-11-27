// The Learn page: every flag with its traits, to search and filter. The
// tags are Flag Grid's own categories (js/grid.js), so what a flag shows
// here is exactly what decides whether it fits a grid's cell.
// /learn?q=guinea&tags=c-red,-m-star opens filtered.

import { initShell, finishShell } from "./shell.js";
import { COUNTRIES } from "./countries.js";
import { CATEGORIES } from "./grid.js";
import { flagUrl, normaliseName } from "./quiz.js";
import { escapeHtml, hydrateIcons, store } from "./ui.js";

const $ = (id) => document.getElementById(id);
const VIEW_STORAGE = "flagsmatch.learnView";

// "No red" and the like are what excluding a tag is for, so they are not
// tags of their own here.
const TAGS = CATEGORIES.filter((c) => !c.id.startsWith("n-"));
const GROUPS = [
  { kind: "region", label: "Region" },
  { kind: "colour", label: "Colours" },
  { kind: "count", label: "How many colours" },
  { kind: "mark", label: "On the flag" },
  { kind: "other", label: "More" },
];

const FLAGS = COUNTRIES.map((c, i) => ({
  index: i,
  name: c.name,
  subregion: c.subregion,
  key: normaliseName(c.name),
  aliases: c.aliases.map(normaliseName),
  tags: TAGS.filter((t) => t.members.has(i)),
})).sort((a, b) => a.name.localeCompare(b.name, "en"));

const state = { q: "", tags: new Map(), view: "cards" }; // tag id -> 1 shown only, -1 left out

function readState() {
  const params = new URLSearchParams(location.search);
  state.q = params.get("q") ?? "";
  for (const raw of (params.get("tags") ?? "").split(",").filter(Boolean)) {
    const out = raw.startsWith("-");
    const id = out ? raw.slice(1) : raw;
    if (TAGS.some((t) => t.id === id)) state.tags.set(id, out ? -1 : 1);
  }
  state.view = store.get(VIEW_STORAGE) === "list" ? "list" : "cards";
  $("learnSearch").value = state.q;
}

function writeState() {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  const tags = [...state.tags].map(([id, v]) => (v < 0 ? `-${id}` : id));
  if (tags.length) params.set("tags", tags.join(","));
  const query = params.toString();
  history.replaceState(null, "", location.pathname + (query ? `?${query}` : ""));
}

function matches(flag) {
  const q = normaliseName(state.q);
  if (q && !flag.key.includes(q) && !flag.aliases.some((a) => a.startsWith(q))) return false;
  for (const [id, v] of state.tags) {
    const has = flag.tags.some((t) => t.id === id);
    if ((v > 0) !== has) return false;
  }
  return true;
}

function chip(tag, count) {
  const v = state.tags.get(tag.id) ?? 0;
  const status = v > 0 ? "only these" : v < 0 ? "left out" : "";
  return (
    `<button class="tag-chip${v > 0 ? " on" : v < 0 ? " out" : ""}" type="button" data-tag="${tag.id}" ` +
    `aria-pressed="${v !== 0}" aria-label="${escapeHtml(tag.label)}, ${count} flags${status ? `, ${status}` : ""}">` +
    (tag.kind === "colour" ? `<span class="swatch-mini c-${tag.group}" aria-hidden="true"></span>` : "") +
    `${escapeHtml(tag.label)} <span class="tag-count">${count}</span></button>`
  );
}

function renderFilters() {
  const shown = FLAGS.filter(matches);
  $("filterGroups").innerHTML = GROUPS.map((g) => {
    const tags = TAGS.filter((t) => t.kind === g.kind);
    return (
      `<div class="filter-group"><p class="filter-label">${g.label}</p><div class="tag-row">` +
      tags.map((t) => chip(t, shown.filter((f) => f.tags.includes(t)).length)).join("") +
      `</div></div>`
    );
  }).join("");
  $("clearFilters").hidden = !state.tags.size && !state.q;
}

function renderList() {
  const shown = FLAGS.filter(matches);
  $("learnCount").textContent = `${shown.length} of ${FLAGS.length} flags`;
  const list = $("learnList");
  list.className = `learn-list ${state.view}`;
  list.innerHTML = shown.length
    ? shown
        .map(
          (f) =>
            `<li class="learn-item">` +
            `<div class="learn-flag"><img src="${flagUrl(f.index)}" alt="Flag of ${escapeHtml(f.name)}" loading="lazy" draggable="false"></div>` +
            `<div class="learn-body"><h3 class="learn-name">${escapeHtml(f.name)}</h3>` +
            `<p class="learn-where">${escapeHtml(f.subregion)}</p>` +
            `<div class="tag-row">${f.tags
              .map((t) => `<button class="tag-chip small${state.tags.get(t.id) > 0 ? " on" : ""}" type="button" data-tag="${t.id}">${escapeHtml(t.label)}</button>`)
              .join("")}</div></div></li>`
        )
        .join("")
    : `<li class="board-empty">No flag has all of that. Take a tag off, or clear the search.</li>`;
  document.querySelectorAll("#viewPick [data-view]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.view === state.view)));
}

function render() {
  renderFilters();
  renderList();
  writeState();
}

// Off, then only these, then left out, then off again. A tag on a card
// only turns on.
function cycle(id, fromCard) {
  const v = state.tags.get(id) ?? 0;
  if (fromCard) state.tags.set(id, 1);
  else if (v === 0) state.tags.set(id, 1);
  else if (v > 0) state.tags.set(id, -1);
  else state.tags.delete(id);
  render();
}

function boot() {
  initShell();
  readState();
  // Phones start with the filters folded, so the flags show first.
  if (matchMedia("(max-width: 760px)").matches && !state.tags.size) $("learnFilters").open = false;
  render();

  $("learnSearch").addEventListener("input", (e) => {
    state.q = e.target.value;
    render();
  });
  $("filterGroups").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tag]");
    if (btn) cycle(btn.dataset.tag, false);
  });
  $("learnList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tag]");
    if (btn) cycle(btn.dataset.tag, true);
  });
  $("clearFilters").addEventListener("click", (e) => {
    e.preventDefault();
    state.tags.clear();
    state.q = "";
    $("learnSearch").value = "";
    render();
  });
  $("viewPick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-view]");
    if (!btn) return;
    state.view = btn.dataset.view;
    store.set(VIEW_STORAGE, state.view);
    renderList();
  });
  hydrateIcons();
  finishShell();
}

boot();
