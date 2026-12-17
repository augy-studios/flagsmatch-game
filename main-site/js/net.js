// Host and guest pairing over PeerJS, per docs/STUN-p2p-spec.md, with the
// Cloudflare TURN fallback from docs/CFTURN-p2p-spec.md.
//
// Two devices find each other with a six character code through PeerJS's
// public broker, then talk over a WebRTC data channel. A guest tries the
// direct STUN path first. If that cannot open, it fetches short-lived TURN
// credentials from /api/turn and tries once more with a Cloudflare relay in
// its ICE list. If the credentials cannot be fetched, it stays STUN only.
// The host is STUN only: a relay address is a public one it can reach.
//
// No TURN URL or credential is ever in this file; they arrive at runtime.
//
// PeerJS is loaded only when somebody hosts or joins, and is never cached by
// the service worker. Everything else in the app works without it.

import { getPlayerId, validPlayerId } from "./player-id.js";

const PEERJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js";
const PEER_PREFIX = "flagsmatch-";
const CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789";
export const CODE_LENGTH = 6;
// 2: Expert's wrong guesses and hints, in answers and in packed logs.
export const PROTOCOL_VERSION = 3;
const CONNECT_TIMEOUT_MS = 15000;

// Every new Peer passes its ICE list itself: PeerJS's default includes a
// public TURN relay of its own.
const STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];
const TURN_ENDPOINT = "/api/turn";
const TURN_FETCH_TIMEOUT_MS = 5000;
// A relay allocation adds a little time.
export const RELAY_TIMEOUT_MS = 20000;

function peerOptions(iceServers = STUN_SERVERS) {
  return { debug: 0, config: { iceServers } };
}

// Who gets a single guest seat, as a pure function so it can be tested.
// `held` is the pids of guests seated now, `seatPid` the pid that owns the
// seat once a game has started (even while its link is down). Returns "seat",
// "replace" (same pid: a reload or reconnect) or "full".
export function seatDecision({ held, count = held.length, seatPid = null, locked = false, pid = null }) {
  if (pid && held.includes(pid)) return "replace";
  if (count > 0) return "full";
  if (locked && seatPid && pid !== seatPid) return "full";
  return "seat";
}

const BROKER_ERRORS = new Set(["network", "server-error", "socket-error", "socket-closed", "disconnected"]);

/* ---- codes ---- */

export function generateCode() {
  // Bytes at or above this would make some characters likelier than others.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}

export function normaliseCode(input) {
  return String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
}

export function isValidCode(input) {
  const code = normaliseCode(input);
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
}

/* ---- relay ---- */

// In memory only: the credentials are a spending token, never stored.
let relayCache = null; // { iceServers, expiresAt }

function hasTurn(iceServers) {
  return iceServers.some((s) => [].concat(s?.urls ?? []).some((u) => /^turns?:/.test(u)));
}

// The STUN list plus Cloudflare's TURN entries, or null when the relay is
// unavailable for any reason (403, 429, 503, a timeout, a bad answer).
export async function getRelayIceServers() {
  if (relayCache && Date.now() < relayCache.expiresAt) return relayCache.iceServers;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURN_FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(TURN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
    if (!r.ok) return null;
    const { iceServers, ttl } = await r.json();
    if (!Array.isArray(iceServers) || !hasTurn(iceServers)) return null;

    // The STUN entries stay, so a direct pair can still win.
    const list = [...STUN_SERVERS, ...iceServers];
    // Reused until 10 minutes before they expire.
    const seconds = Number.isFinite(ttl) ? ttl : 0;
    relayCache = { iceServers: list, expiresAt: Date.now() + Math.max(0, seconds - 600) * 1000 };
    return list;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Whether a link's selected candidate pair goes through a relay, on either
// side. For the "via relay" note, and for testing.
export async function isRelayed(link) {
  const pc = link?.peerConnection;
  if (!pc) return false;
  try {
    const stats = await pc.getStats();

    let pair = null;
    stats.forEach((s) => {
      if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
    });
    if (!pair) {
      stats.forEach((s) => {
        if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s;
      });
    }
    if (!pair) return false;

    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    return local?.candidateType === "relay" || remote?.candidateType === "relay";
  } catch {
    return false;
  }
}

/* ---- library ---- */

let peerLibrary = null;

function loadPeerJs() {
  if (peerLibrary) return Promise.resolve(peerLibrary);
  if (window.Peer) return Promise.resolve((peerLibrary = window.Peer));

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = PEERJS_URL;
    script.async = true;
    script.onload = () =>
      window.Peer ? resolve((peerLibrary = window.Peer)) : reject(new Error("PeerJS did not define Peer"));
    script.onerror = () => reject(new Error("Could not load PeerJS"));
    document.head.appendChild(script);
  });
}

export function describePeerError(error) {
  switch (error?.type) {
    case "peer-unavailable":
      return "Nobody is hosting with that code. Check it and try again.";
    case "unavailable-id":
      return "That code is already in use. Generate a new one.";
    case "network":
    case "server-error":
    case "socket-error":
    case "socket-closed":
      return "Cannot reach the pairing service. Everything else still works.";
    case "browser-incompatible":
      return "This browser cannot make peer-to-peer connections.";
    default:
      return "The connection failed.";
  }
}

/* ---- shared ---- */

class Connection extends EventTarget {
  constructor() {
    super();
    this.peer = null;
    this.status = "idle";
  }

  setStatus(status, detail = {}) {
    this.status = status;
    this.dispatchEvent(new CustomEvent("status", { detail: { status, ...detail } }));
  }

  bindLink(link) {
    // A link that closes without ever opening never reached the other device.
    let everOpened = false;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.onLinkClosed(link, everOpened);
    };

    link.on("open", () => {
      everOpened = true;
      this.onLinkOpen(link);
    });
    link.on("data", (message) => {
      if (!message || typeof message !== "object" || typeof message.type !== "string") return;
      this.dispatchEvent(new CustomEvent("message", { detail: { message, from: link.peer } }));
    });
    link.on("close", finish);
    link.on("error", finish);
  }

  // The broker socket can drop while channels stay up. Re-register under the
  // same id, backing off while it keeps failing.
  watchBroker() {
    const peer = this.peer;
    let delay = 1000;
    peer.on("open", () => {
      delay = 1000;
    });
    peer.on("disconnected", () => {
      setTimeout(() => {
        if (this.peer === peer && !peer.destroyed && peer.disconnected) peer.reconnect();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    });
  }

  destroyPeer() {
    // Cleared first, so the disconnect that destroy() causes is not retried.
    const peer = this.peer;
    this.peer = null;
    peer?.destroy();
  }
}

/* ---- host ---- */

export class Host extends Connection {
  constructor({ maxGuests = 1 } = {}) {
    super();
    this.maxGuests = maxGuests;
    this.seatPid = null; // single-guest seat owner, kept while its link is down
    this.seatLocked = false; // set once a game has started
    this.links = new Map(); // guest peer id -> open link
  }

  // From the first game on, a single seat belongs to its guest's player id.
  lockSeat() {
    this.seatLocked = true;
  }

  async start(code) {
    const Peer = await loadPeerJs();
    this.code = code;
    this.setStatus("connecting");

    this.peer = new Peer(PEER_PREFIX + code, peerOptions());
    this.watchBroker();

    this.peer.on("open", () => this.refreshStatus());
    this.peer.on("connection", (link) => {
      link.pid = validPlayerId(link.metadata?.pid);
      if (this.maxGuests === 1) {
        const verdict = seatDecision({
          held: [...this.links.values()].map((l) => l.pid).filter(Boolean),
          count: this.links.size,
          seatPid: this.seatPid,
          locked: this.seatLocked,
          pid: link.pid,
        });
        if (verdict === "full") {
          this.refuseOnOpen(link);
          return;
        }
        // Same player coming back: the old link goes, the seat stays theirs.
        if (verdict === "replace") for (const old of [...this.links.values()]) if (old.pid === link.pid) this.drop(old);
        this.seatPid = link.pid;
      } else if (this.links.size >= this.maxGuests) {
        this.refuseOnOpen(link);
        return;
      }
      this.bindLink(link);
    });
    this.peer.on("error", (error) => {
      if (error?.type === "unavailable-id") {
        this.setStatus("error", { message: describePeerError(error), taken: true });
        return;
      }
      // Guests already attached do not need the broker.
      if (this.links.size > 0 && BROKER_ERRORS.has(error?.type)) return;
      this.setStatus("error", { message: describePeerError(error) });
    });
  }

  // Told it is full, then closed with a flush so the notice arrives.
  refuseOnOpen(link) {
    link.on("open", () => {
      try {
        link.send({ type: "full" });
      } catch {
        // Already closing.
      }
      link.close({ flush: true });
    });
  }

  onLinkOpen(link) {
    this.links.set(link.peer, link);
    this.dispatchEvent(new CustomEvent("join", { detail: { id: link.peer } }));
    this.refreshStatus();
  }

  onLinkClosed(link) {
    // Links this end dropped, and links that never opened, are not in the map.
    if (this.links.get(link.peer) !== link) return;
    this.links.delete(link.peer);
    this.dispatchEvent(new CustomEvent("leave", { detail: { id: link.peer } }));
    this.refreshStatus();
  }

  // A guest that dropped and one that never came look the same from here.
  refreshStatus() {
    this.setStatus(this.links.size > 0 ? "connected" : "waiting");
  }

  // Removed before closing: close() emits "close" synchronously.
  drop(link) {
    this.links.delete(link.peer);
    link.close();
  }

  dropAll() {
    for (const link of [...this.links.values()]) this.drop(link);
    this.refreshStatus();
  }

  // To one guest when `to` is given, otherwise to all of them.
  send(message, to) {
    for (const [id, link] of this.links) {
      if (to && id !== to) continue;
      try {
        link.send(message);
      } catch {
        // Closed between the check and the send; its close handler reports it.
      }
    }
  }

  // Leaving on purpose, or unloading: guests are told (`bye` or
  // `host-reload`), then closed with a flush so it arrives.
  farewell(type) {
    this.send({ type });
    for (const link of [...this.links.values()]) {
      this.links.delete(link.peer);
      try {
        link.close({ flush: true });
      } catch {
        // Already closed.
      }
    }
    const peer = this.peer;
    this.peer = null;
    setTimeout(() => peer?.destroy(), 1000);
    this.setStatus("idle");
  }

  close() {
    for (const link of [...this.links.values()]) this.drop(link);
    this.destroyPeer();
    this.setStatus("idle");
  }
}

/* ---- guest ---- */

export class Guest extends Connection {
  constructor() {
    super();
    this.link = null;
    this.timer = null;
  }

  // `iceServers` undefined means STUN only; the relay attempt passes the list
  // from getRelayIceServers and RELAY_TIMEOUT_MS.
  async connect(code, metadata, { iceServers, timeoutMs = CONNECT_TIMEOUT_MS } = {}) {
    const Peer = await loadPeerJs();
    this.setStatus("connecting");

    this.peer = new Peer(peerOptions(iceServers));
    this.watchBroker();

    // Nothing errors when ICE cannot find a path; it just keeps trying.
    this.timer = setTimeout(() => {
      if (this.status !== "connecting") return;
      this.hangUp();
      this.setStatus("unreachable");
    }, timeoutMs);

    // once, not on: a broker reconnect fires "open" again.
    this.peer.once("open", () => {
      this.link = this.peer.connect(PEER_PREFIX + code, { reliable: true, metadata: { ...metadata, pid: getPlayerId() } });
      this.bindLink(this.link);
    });
    this.peer.on("error", (error) => {
      if (this.status === "connected" && BROKER_ERRORS.has(error?.type)) return;
      this.hangUp();
      this.setStatus("error", { message: describePeerError(error), type: error?.type });
    });
  }

  onLinkOpen(link) {
    if (link !== this.link) return;
    clearTimeout(this.timer);
    this.setStatus("connected");
    this.send({ type: "hello", v: PROTOCOL_VERSION, pid: getPlayerId() });
  }

  onLinkClosed(link, everOpened) {
    if (link !== this.link) return;
    this.link = null;
    this.setStatus(everOpened ? "dropped" : "unreachable");
  }

  send(message) {
    if (!this.link?.open) return;
    try {
      this.link.send(message);
    } catch {
      // As on the host.
    }
  }

  // Leaving on purpose: `bye` first, and a flushed close so it arrives.
  leave() {
    this.send({ type: "bye" });
    clearTimeout(this.timer);
    const link = this.link;
    const peer = this.peer;
    this.link = null;
    this.peer = null;
    link?.close({ flush: true });
    setTimeout(() => peer?.destroy(), 1000);
    this.setStatus("idle");
  }

  hangUp() {
    clearTimeout(this.timer);
    const link = this.link;
    this.link = null;
    link?.close();
    this.destroyPeer();
  }

  close() {
    this.hangUp();
    this.setStatus("idle");
  }
}
