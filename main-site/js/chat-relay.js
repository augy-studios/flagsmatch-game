// The host's side of live chat, with no DOM and no network so node can test
// it. The host is the only one that cleans, rate limits and relays: a guest's
// raw text goes in, the cleaned text (or a refusal) comes out.
//
// Nothing here is stored anywhere; a relay lives as long as the game does.

import { cleanChat, makeRateLimit } from "./chat-core.js";
import { validPlayerId } from "./player-id.js";

// Hidden player ids kept for a reload of the host, at most this many.
export const BANNED_PIDS_CAP = 50;

// The saved list (a JSON array in sessionStorage) as a clean array of ids.
export function parseBannedPids(raw) {
  let list;
  try {
    list = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.map(validPlayerId).filter(Boolean).slice(-BANNED_PIDS_CAP);
}

export function makeChatRelay() {
  const limit = makeRateLimit();
  return {
    // `senderId` is the host's own id for that player, never anything the
    // message says. Returns { kind: "drop" }, { kind: "slow" } or
    // { kind: "send", text }.
    accept(senderId, raw, now = Date.now()) {
      if (typeof raw !== "string") return { kind: "drop" };
      const text = cleanChat(raw);
      if (text === null) return { kind: "drop" };
      if (!limit.allow(senderId, now)) return { kind: "slow" };
      return { kind: "send", text };
    },
    forget(senderId) {
      limit.forget(senderId);
    },
  };
}

// Removed players, for the rest of the session: by connection id, and by the
// id the guest's tab keeps (so a reload does not get it back in).
export function makeBanList() {
  const peers = new Set();
  const ids = new Set();
  // Hidden per-browser ids (js/player-id.js): unlike a connection id or the
  // tab's id they survive a reload and a new tab. Never shown or relayed.
  const pids = new Set();
  return {
    ban(peerId, playerId, pid) {
      if (peerId) peers.add(peerId);
      if (playerId) ids.add(playerId);
      const clean = validPlayerId(pid);
      if (!clean) return;
      pids.delete(clean);
      pids.add(clean);
      while (pids.size > BANNED_PIDS_CAP) pids.delete(pids.values().next().value);
    },
    has(peerId, playerId, pid) {
      return peers.has(peerId) || (playerId !== undefined && ids.has(playerId)) || pids.has(validPlayerId(pid));
    },
    pids,
    // Restore saved ids (a host reload that reopens the same code).
    restorePids(raw) {
      for (const pid of parseBannedPids(raw)) pids.add(pid);
    },
    savePids: () => JSON.stringify([...pids]),
    peerBanned(peerId) {
      return peers.has(peerId);
    },
  };
}
