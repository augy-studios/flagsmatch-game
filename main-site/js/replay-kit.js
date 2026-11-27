// A replay player for the games besides Classic (whose own is replay.js):
// the same controls and look. Play, pause, a step either way, the start
// and the end, a slider, a list of every move to jump to, and 0.5x, 1x, 2x
// or 4x, remembered in the same place as Classic's speed.
//
// A game hands it a script:
//   steps   [{ hold, label }]: hold is how long the step stays up at 1x
//           before the next, label what the line under the slider says
//   items   [{ text, mark, icon, step, label }]: the list to jump through;
//           mark is "ok", "bad" or "skip", step the step it jumps to
//   render  (k) => draws the game as it stood at step k, from nothing
//
//   const player = new ReplayPlayer(container);
//   player.load(script, { autoplay });
//   player.stop();

import { escapeHtml, hydrateIcons, store } from "./ui.js";

const SPEEDS = [0.5, 1, 2, 4];
const SPEED_STORAGE = "flagsmatch.replaySpeed";
// A long think is cut to this, so a replay never sits still for minutes.
export const THINK_CAP_MS = 8000;

const players = new Set();

export class ReplayPlayer {
  constructor(root) {
    this.root = root;
    this.timer = null;
    this.script = null;
    this.pos = 0;
    const saved = Number(store.get(SPEED_STORAGE));
    this.speed = SPEEDS.includes(saved) ? saved : 1;
    root.classList.add("replay");
    root.setAttribute("aria-label", "Replay");
    root.innerHTML = `
      <div class="replay-controls">
        <button class="icon-btn" data-act="start" type="button" aria-label="Back to the start"><span data-icon="skipBack"></span></button>
        <button class="icon-btn" data-act="back" type="button" aria-label="Back a step" aria-keyshortcuts="ArrowLeft"><span data-icon="stepBack"></span></button>
        <button class="icon-btn play-btn" data-act="play" type="button" aria-label="Play" aria-keyshortcuts="Space"><span data-icon="play"></span></button>
        <button class="icon-btn" data-act="forward" type="button" aria-label="Forward a step" aria-keyshortcuts="ArrowRight"><span data-icon="stepForward"></span></button>
        <button class="icon-btn" data-act="end" type="button" aria-label="To the end"><span data-icon="skipForward"></span></button>
      </div>
      <div class="mode-toggle speed-pick" role="radiogroup" aria-label="Replay speed">
        ${SPEEDS.map((s) => `<button class="mode-btn" type="button" role="radio" aria-checked="false" data-speed="${s}">${s}×</button>`).join("")}
      </div>
      <input class="scrub" type="range" min="0" max="0" value="0" aria-label="Replay position">
      <p class="replay-label" aria-live="polite"></p>
      <ol class="turn-list" aria-label="Every move in the game"></ol>`;
    this.el = (sel) => root.querySelector(sel);
    hydrateIcons(root);
    this.syncSpeed();
    players.add(this);

    root.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      const speed = e.target.closest("[data-speed]")?.dataset.speed;
      const item = e.target.closest("[data-step]")?.dataset.step;
      if (act === "start") this.jump(0);
      else if (act === "back") this.step(-1);
      else if (act === "forward") this.step(1);
      else if (act === "end") this.jump(this.last);
      else if (act === "play") this.timer ? this.pause() : this.play();
      else if (speed) this.setSpeed(Number(speed));
      else if (item !== undefined) this.jump(Number(item));
    });
    this.el(".scrub").addEventListener("input", (e) => this.jump(Number(e.target.value)));
    document.addEventListener("keydown", (e) => this.onKey(e));
  }

  get last() {
    return this.script ? this.script.steps.length - 1 : 0;
  }

  load(script, { autoplay = false } = {}) {
    this.pause();
    this.script = script;
    this.el(".scrub").max = String(this.last);
    this.el(".turn-list").innerHTML = script.items
      .map(
        (it, i) =>
          `<li><button type="button" class="turn-btn" data-step="${it.step}" aria-label="${escapeHtml(it.label ?? it.text)}">` +
          `<span class="turn-mark ${it.mark}" data-icon="${it.icon}"></span>` +
          `<span class="turn-num">${i + 1}</span><span class="turn-name">${escapeHtml(it.text)}</span></button></li>`
      )
      .join("");
    hydrateIcons(this.el(".turn-list"));
    if (autoplay && this.last > 0) {
      this.show(0);
      this.play();
    } else {
      this.show(this.last);
    }
  }

  stop() {
    this.pause();
    this.script = null;
  }

  show(k) {
    if (!this.script) return;
    k = Math.max(0, Math.min(this.last, k));
    this.pos = k;
    this.script.render(k);
    this.el(".scrub").value = String(k);
    this.el(".replay-label").textContent = this.script.steps[k].label ?? "";
    this.el('[data-act="back"]').disabled = this.el('[data-act="start"]').disabled = k === 0;
    this.el('[data-act="forward"]').disabled = this.el('[data-act="end"]').disabled = k === this.last;
    // The item this step belongs to: the last one starting at or before it.
    const items = this.script.items;
    let current = -1;
    items.forEach((it, i) => {
      if (it.step <= k) current = i;
    });
    const list = this.el(".turn-list");
    list.querySelectorAll(".turn-btn").forEach((b, i) => {
      b.classList.toggle("current", i === current);
      if (i === current) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    });
    const on = list.querySelector(".turn-btn.current");
    if (on) {
      const top = on.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - 30) list.scrollTop = top - 40;
    }
  }

  step(delta, fromTimer = false) {
    if (!fromTimer) this.pause();
    const next = this.pos + delta;
    if (next < 0 || next > this.last) return false;
    this.show(next);
    return true;
  }

  jump(k) {
    this.pause();
    this.show(k);
  }

  holdFor(k) {
    return Math.min(this.script.steps[k].hold, THINK_CAP_MS) / this.speed;
  }

  setSpeed(speed) {
    if (!SPEEDS.includes(speed)) return;
    this.speed = speed;
    store.set(SPEED_STORAGE, String(speed));
    // Every player on the page, so they all agree.
    players.forEach((p) => {
      p.speed = speed;
      p.syncSpeed();
    });
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = setTimeout(this.ticking, this.holdFor(this.pos));
    }
  }

  syncSpeed() {
    this.root.querySelectorAll("[data-speed]").forEach((el) => el.setAttribute("aria-checked", String(Number(el.dataset.speed) === this.speed)));
  }

  play() {
    if (!this.script) return;
    clearTimeout(this.timer);
    if (this.pos >= this.last) this.show(0);
    this.syncPlayButton(true);
    const tick = () => {
      if (!this.step(1, true) || this.pos >= this.last) {
        this.pause();
        return;
      }
      this.timer = setTimeout(tick, this.holdFor(this.pos));
    };
    this.ticking = tick;
    this.timer = setTimeout(tick, this.holdFor(this.pos));
  }

  pause() {
    clearTimeout(this.timer);
    this.timer = null;
    this.ticking = null;
    this.syncPlayButton(false);
  }

  syncPlayButton(playing) {
    const btn = this.el('[data-act="play"]');
    btn.setAttribute("aria-label", playing ? "Pause" : "Play");
    btn.querySelector("[data-icon]").setAttribute("data-icon", playing ? "pause" : "play");
    hydrateIcons(btn);
  }

  // Keys while this player is on screen and nothing else has them.
  onKey(e) {
    if (!this.script || !this.root.offsetParent) return;
    if (document.querySelector(".modal-backdrop:not(.hidden)")) return;
    if (e.target.closest("input, textarea, select")) return;
    if (e.key === "ArrowLeft") this.step(-1);
    else if (e.key === "ArrowRight") this.step(1);
    else if (e.key === " " && !e.target.closest("button, a")) {
      if (!e.repeat) this.timer ? this.pause() : this.play();
    } else return;
    e.preventDefault();
  }
}
