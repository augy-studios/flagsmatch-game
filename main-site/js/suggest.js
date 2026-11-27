// Country suggestions under a text box: names only, never flags, since a
// flag in the list would give a flag question away. Arrow keys move,
// Enter picks, Escape closes; the box keeps focus throughout.
//
//   const s = attachSuggest(input, list, { onPick(country), enabled() });
//   s.active()   the highlighted country, or -1
//   s.close()

import { COUNTRIES } from "./countries.js";
import { normaliseName } from "./quiz.js";
import { escapeHtml } from "./ui.js";

const MAX = 6;
const NAMES = COUNTRIES.map((c, i) => ({
  index: i,
  name: c.name,
  key: normaliseName(c.name),
  aliases: c.aliases.map(normaliseName).filter((a) => a.length >= 2),
})).sort((a, b) => a.name.localeCompare(b.name, "en"));

export function attachSuggest(input, list, { onPick, enabled = () => true }) {
  let items = [];
  let active = -1;
  const id = list.id || "suggest";

  function sync() {
    list.querySelectorAll("[role=option]").forEach((el, i) => el.setAttribute("aria-selected", String(i === active)));
    const item = items[active];
    if (item) input.setAttribute("aria-activedescendant", `${id}-${item.index}`);
    else input.removeAttribute("aria-activedescendant");
  }

  function close() {
    items = [];
    active = -1;
    list.classList.add("hidden");
    list.innerHTML = "";
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function render() {
    const q = normaliseName(input.value);
    if (!q || !enabled()) return close();
    const starts = NAMES.filter((c) => c.key.startsWith(q) || c.aliases.some((a) => a.startsWith(q)));
    const within = NAMES.filter((c) => !starts.includes(c) && c.key.includes(q));
    items = [...starts, ...within].slice(0, MAX);
    active = items.length ? 0 : -1;
    if (!items.length) return close();
    list.innerHTML = items
      .map((c, i) => `<li id="${id}-${c.index}" role="option" aria-selected="${i === active}" data-country="${c.index}">${escapeHtml(c.name)}</li>`)
      .join("");
    list.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
    sync();
  }

  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      sync();
    } else if (e.key === "Escape" && items.length) {
      e.stopPropagation();
      close();
    }
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
  list.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("click", (e) => {
    const item = e.target.closest("[data-country]");
    if (item) onPick(Number(item.dataset.country));
  });

  return { active: () => items[active]?.index ?? -1, close };
}
