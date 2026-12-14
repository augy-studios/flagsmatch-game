// The chat panel: a button with an unread badge, a drawer with the message
// list, a text box, quick reactions, and a mute toggle per player. DOM only.
// The rules (filter, rate limit, relay) live in chat-core.js and
// chat-relay.js; multiplayer.js wires this to the connection.
//
// Everything a player typed is put on the page with textContent, never as
// markup. Messages live in this page only: nothing is stored or sent to a
// server, and reset() clears them when the game ends.

import { CHAT_MAX, CHAT_KEEP, QUICK_CHAT, cleanChat, chatEnabled, setChatEnabled } from "./chat-core.js";
import { hydrateIcons } from "./ui.js";

const $ = (id) => document.getElementById(id);

let sendFn = () => false;
let open = false;
let unread = 0;
let active = false;
// In memory for this session: from -> name.
const muted = new Set();
const people = new Map();

function build() {
  const root = document.createElement("div");
  root.id = "chatRoot";
  root.innerHTML = `
    <button id="chatBtn" class="chat-btn hidden" type="button" aria-label="Open chat" aria-expanded="false" aria-controls="chatPanel">
      <span data-icon="chat"></span><span id="chatBadge" class="chat-badge hidden" aria-hidden="true">0</span>
    </button>
    <section id="chatPanel" class="chat-panel hidden" aria-label="Chat">
      <div class="chat-head">
        <h3 class="chat-title">Chat</h3>
        <button id="chatClose" class="icon-btn small" type="button" aria-label="Close chat"><span data-icon="close"></span></button>
      </div>
      <div id="chatPeople" class="chat-people" aria-label="Mute players"></div>
      <div id="chatLog" class="chat-log" role="log" aria-live="polite" aria-relevant="additions" tabindex="0"></div>
      <div id="chatQuick" class="chat-quick"></div>
      <form id="chatForm" class="chat-form" autocomplete="off">
        <label for="chatInput" class="visually-hidden">Message</label>
        <input id="chatInput" class="field" type="text" maxlength="${CHAT_MAX}" placeholder="Say something" enterkeyhint="send" autocomplete="off">
        <span id="chatCount" class="chat-count hidden" aria-hidden="true"></span>
        <button id="chatSend" class="btn btn-primary pill" type="submit">Send</button>
      </form>
      <p id="chatNote" class="chat-note" role="status"></p>
      <button id="chatOff" class="chat-off" type="button">Turn chat off</button>
    </section>`;
  document.body.append(root);
  hydrateIcons(root);

  $("chatQuick").replaceChildren(
    ...QUICK_CHAT.map((text) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chat-chip";
      b.textContent = text;
      b.addEventListener("click", () => submit(text));
      return b;
    })
  );
}

function setOpen(next) {
  open = next && active;
  $("chatPanel").classList.toggle("hidden", !open);
  $("chatBtn").setAttribute("aria-expanded", String(open));
  $("chatBtn").setAttribute("aria-label", open ? "Close chat" : unread ? `Open chat, ${unread} unread` : "Open chat");
  if (open) {
    unread = 0;
    renderBadge();
    const log = $("chatLog");
    log.scrollTop = log.scrollHeight;
    $("chatInput").focus();
  }
}

function renderBadge() {
  const badge = $("chatBadge");
  badge.textContent = unread > 9 ? "9+" : String(unread);
  badge.classList.toggle("hidden", unread === 0);
  if (!open) $("chatBtn").setAttribute("aria-label", unread ? `Open chat, ${unread} unread` : "Open chat");
}

function note(text) {
  $("chatNote").textContent = text;
}

function submit(raw) {
  const cleaned = cleanChat(raw);
  if (cleaned === null) {
    note("Type something to send.");
    return;
  }
  note("");
  if (sendFn(cleaned) !== false) {
    if (raw === $("chatInput").value) $("chatInput").value = "";
    updateCount();
  }
}

function updateCount() {
  const n = [...$("chatInput").value].length;
  const el = $("chatCount");
  el.classList.toggle("hidden", n < CHAT_MAX - 40);
  el.textContent = `${CHAT_MAX - n}`;
}

function append(line) {
  const log = $("chatLog");
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 30;
  log.append(line);
  while (log.children.length > CHAT_KEEP) log.firstElementChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
}

function renderPeople() {
  const box = $("chatPeople");
  const rows = [...people].map(([from, name]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chat-mute";
    const isMuted = muted.has(from);
    b.setAttribute("aria-pressed", String(isMuted));
    b.textContent = `${isMuted ? "Unmute" : "Mute"} ${name}`;
    b.addEventListener("click", () => {
      if (muted.has(from)) muted.delete(from);
      else muted.add(from);
      renderPeople();
    });
    return b;
  });
  box.replaceChildren(...rows);
  box.classList.toggle("hidden", rows.length === 0);
}

export const chatUi = {
  init({ send }) {
    sendFn = send;
    build();
    $("chatBtn").addEventListener("click", () => setOpen(!open));
    $("chatClose").addEventListener("click", () => {
      setOpen(false);
      $("chatBtn").focus();
    });
    $("chatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      submit($("chatInput").value);
    });
    $("chatInput").addEventListener("input", updateCount);
    // Typing here must never reach the game's keyboard shortcuts.
    $("chatPanel").addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        setOpen(false);
        $("chatBtn").focus();
      }
    });
    $("chatOff").addEventListener("click", () => {
      setChatEnabled(false);
      chatUi.syncEnabled();
    });

    const sw = $("chatSwitch");
    sw?.addEventListener("click", () => {
      setChatEnabled(!chatEnabled());
      chatUi.syncEnabled();
    });
    $("settingsBtn")?.addEventListener("click", () => chatUi.syncEnabled());
    chatUi.syncEnabled();
  },

  // Shown only while connected in a multiplayer session, and only when on.
  setActive(next) {
    active = Boolean(next) && chatEnabled();
    $("chatBtn").classList.toggle("hidden", !active);
    if (!active) setOpen(false);
  },

  syncEnabled() {
    const on = chatEnabled();
    const sw = $("chatSwitch");
    if (sw) {
      sw.setAttribute("aria-checked", String(on));
      sw.querySelector(".switch-state").textContent = on ? "On" : "Off";
    }
    if (!on) chatUi.setActive(false);
  },

  // { from, name, text, own }. The caller has already checked chatEnabled().
  add({ from, name, text, own }) {
    if (!own && muted.has(from)) return;
    if (!own) {
      if (!people.has(from) || people.get(from) !== name) {
        people.set(from, name);
        renderPeople();
      }
    }
    const line = document.createElement("div");
    line.className = own ? "chat-line own" : "chat-line";
    const who = document.createElement("span");
    who.className = "chat-name";
    who.textContent = own ? "You" : name;
    line.append(who, document.createTextNode(": "));
    const body = document.createElement("span");
    body.className = "chat-text";
    body.textContent = text;
    line.append(body);
    append(line);
    if (!open && !own) {
      unread++;
      renderBadge();
    }
  },

  system(text) {
    const line = document.createElement("div");
    line.className = "chat-line system";
    line.textContent = text;
    append(line);
  },

  // The session ended: nothing is kept.
  reset() {
    if (!$("chatLog")) return;
    $("chatLog").replaceChildren();
    $("chatInput").value = "";
    muted.clear();
    people.clear();
    unread = 0;
    renderPeople();
    renderBadge();
    note("");
    chatUi.setActive(false);
  },

  notice(text) {
    note(text);
  },
};
