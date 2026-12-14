// The host's side of live chat, with no DOM and no network so node can test
// it. The host is the only one that cleans, rate limits and relays: a guest's
// raw text goes in, the cleaned text (or a refusal) comes out.
//
// Nothing here is stored anywhere; a relay lives as long as the game does.

import { cleanChat, makeRateLimit } from "./chat-core.js";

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
  return {
    ban(peerId, playerId) {
      if (peerId) peers.add(peerId);
      if (playerId) ids.add(playerId);
    },
    has(peerId, playerId) {
      return peers.has(peerId) || (playerId !== undefined && ids.has(playerId));
    },
    peerBanned(peerId) {
      return peers.has(peerId);
    },
  };
}
