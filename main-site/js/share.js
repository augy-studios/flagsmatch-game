// Sharing a replay, for every game: a short link (/r/K7QM2X) when the
// server can make one, else the long link that carries the whole game, so
// sharing works offline too. Then the share sheet, or the clipboard.

import { api } from "./api.js";
import { longLink } from "./replays.js";
import { copyText } from "./ui.js";

const cache = new Map(); // a replay's long link -> its short one, this page view

// replay: { game, seed (text), log, mode, game_id? }; game_id is a ranked
// game's own, so the link can show its checked score. label: the button's
// text, which says how it went. Resolves to the link shared.
export async function shareReplay(replay, label, { title = "Flags Match replay", text = "" } = {}) {
  const long = longLink(location.origin, replay);
  // A long link can be edited, so it never carries a score.
  let url = cache.get(long);
  if (!url) {
    label.textContent = "Making a link";
    try {
      const { code } = await api.shareReplay(replay);
      url = `${location.origin}/r/${code}`;
      cache.set(long, url);
    } catch {
      url = long;
    }
  }
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      label.textContent = "Shared";
      return url;
    } catch (err) {
      if (err?.name === "AbortError") {
        label.textContent = "Share replay";
        return url;
      }
    }
  }
  label.textContent = (await copyText(url)) ? "Link copied" : "Copy failed";
  return url;
}

// A short link's code from this page's address, or null.
export function codeFromPath(pathname = location.pathname) {
  const m = /^\/r\/([A-Za-z0-9]{6})\/?$/.exec(pathname);
  return m ? m[1].toUpperCase() : null;
}

// What a shared replay says about its score: the server's, for a ranked
// game, or why there is none.
export function sharedScoreText(verified, fmt = (n) => n.toLocaleString("en")) {
  if (!verified) return "A shared replay shows no score unless the server checked the game when it was played.";
  return `${fmt(verified.score)} points, checked by the server when it was played` + (verified.name ? `, and on the leaderboard as ${verified.name}.` : ".");
}
