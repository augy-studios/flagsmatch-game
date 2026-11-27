import { initShell, finishShell } from "./shell.js";
import { initGame, readReplayLink, watch as watchClassic, clearReplayParams } from "./game.js";
import { initGrid, watchGrid } from "./grid-game.js";
import { initPeek, watchPeek } from "./peek-game.js";
import { initPinpoint, watchPin } from "./pinpoint-game.js";
import { readReplay, fromLongLink } from "./replays.js";
import { codeFromPath } from "./share.js";
import { api } from "./api.js";
import { initMultiplayer } from "./multiplayer.js";
import { initSettings } from "./settings.js";

// A join link: /?join=CODE. Read once, then taken out of the address so a
// reload does not ask to join again.
function takeJoinCode() {
  const params = new URLSearchParams(location.search);
  const joinCode = params.get("join");
  if (joinCode !== null) {
    params.delete("join");
    const rest = params.toString();
    history.replaceState(null, "", location.pathname + (rest ? `?${rest}` : "") + location.hash);
  }
  return joinCode;
}

// A replay of any game, { game, seed, log, mode }, on its game's screen.
function openReplay(raw) {
  const r = readReplay(raw);
  if (r) r.verified = raw.verified ?? null;
  if (!r) {
    clearReplayParams();
    document.getElementById("startNote").textContent = "That replay link is damaged, or from a different version of the game.";
    return;
  }
  if (r.game === "classic") watchClassic({ seed: r.seed, game: r.game_, entries: r.entries, mode: r.mode, shared: true, verified: r.verified });
  else if (r.game === "grid") watchGrid(r);
  else if (r.game === "peek") watchPeek(r);
  else watchPin(r);
}

// /r/<code>: what it stands for comes from the API. It stays in the
// address while it is watched, so a reload shows it again.
async function openShortLink(code) {
  const note = document.getElementById("startNote");
  note.textContent = "Opening the replay.";
  try {
    openReplay(await api.replay(code));
    note.textContent = "";
  } catch (err) {
    clearReplayParams();
    note.textContent =
      err.code === "offline"
        ? "That replay link needs a connection to open."
        : err.code === "not_found"
          ? "There is no replay at that link."
          : "That replay could not be opened. Try the link again in a moment.";
  }
}

function boot() {
  initShell();
  initSettings();
  const joinCode = takeJoinCode();
  // A shared replay: /?watch=...&seed=...&mode=...; see game.js. It stays
  // in the address while it is watched, so a reload shows it again.
  const replayLink = readReplayLink(new URLSearchParams(location.search));
  initGame({ replayLink });
  initGrid();
  initPeek();
  initPinpoint();
  initMultiplayer({ joinCode });
  const code = codeFromPath();
  const other = fromLongLink(new URLSearchParams(location.search));
  if (code) openShortLink(code);
  else if (other && other.game !== "classic") openReplay(other);
  finishShell();
}

boot();
