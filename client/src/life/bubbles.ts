// DOM speech bubbles for campus-life chatter: at most two on screen, projected over the speaker's head and clamped
// to a safe band of the screen (never over the HUD rows at the top or the controls / chat at the bottom). A speaker
// behind the camera or off-screen is shown as a caption line instead (subtitles). Click / tap dismisses. Text only
// ever goes through textContent.

import * as THREE from 'three';

interface Live { el: HTMLDivElement; key: number; until: number; caption: boolean; text: string }

const CSS = `
.life-bubbles{position:fixed;inset:0;pointer-events:none;z-index:6;font:13px/1.3 system-ui,-apple-system,Segoe UI,sans-serif}
.life-bubble{position:absolute;max-width:min(260px,62vw);padding:6px 10px;border-radius:12px;background:rgba(255,255,255,.94);color:#16202c;
  box-shadow:0 2px 8px rgba(0,0,0,.25);transform:translate(-50%,-100%);pointer-events:auto;cursor:pointer;transition:opacity .25s}
.life-bubble::after{content:"";position:absolute;left:50%;bottom:-6px;margin-left:-6px;border:6px solid transparent;border-bottom:0;border-top-color:rgba(255,255,255,.94)}
.life-bubble.whisper{font-style:italic;color:#4a5566}
.life-bubble.cap{transform:translate(-50%,0);background:rgba(10,16,24,.78);color:#fff;border-radius:8px}
.life-bubble.cap::after{display:none}
.life-bubble.fade{opacity:0}
.life-bubble.notail::after{display:none}
`;

export class LifeBubbles {
  readonly root: HTMLDivElement;
  private readonly live: Live[] = [];
  private readonly v = new THREE.Vector3();
  constructor(parent: HTMLElement = document.body) {
    if (!document.getElementById('life-bubbles-css')) {
      const st = document.createElement('style'); st.id = 'life-bubbles-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    this.root = document.createElement('div');
    this.root.className = 'life-bubbles';
    this.root.setAttribute('aria-live', 'polite');
    parent.appendChild(this.root);
  }

  /** Show a line for speaker `key` (replaces that speaker's bubble; the oldest goes when two are up). */
  say(key: number, text: string, nowS: number, whisper = false): void {
    for (let i = this.live.length - 1; i >= 0; i--) if (this.live[i].key === key) this.drop(i);
    while (this.live.length >= 2) this.drop(0);
    const el = document.createElement('div');
    el.className = 'life-bubble' + (whisper ? ' whisper' : '');
    el.textContent = text;
    el.addEventListener('click', () => { const i = this.live.findIndex((l) => l.el === el); if (i >= 0) this.drop(i); });
    this.root.appendChild(el);
    this.live.push({ el, key, until: nowS + 2.4 + text.length * 0.055, caption: false, text });
  }

  clear(): void { while (this.live.length) this.drop(0); }
  get count(): number { return this.live.length; }
  texts(): string[] { return this.live.map((l) => l.text); }

  private drop(i: number): void { this.live[i].el.remove(); this.live.splice(i, 1); }

  /** Position every bubble. `anchor(key, out)` writes the head position; false = the speaker is gone. */
  update(nowS: number, camera: THREE.Camera, anchor: (key: number, out: THREE.Vector3) => boolean, w = innerWidth, h = innerHeight): void {
    // HUD: info panel + button row top-left (to ~160 px), minimap top-right (to ~200 px), chat / touch controls at the
    // bottom. Bubble bottoms stay between `top` and `bottom` (bubbles grow upwards from their anchor).
    const bottom = h - Math.max(130, h * 0.22), top = Math.min(bottom - 20, Math.max(225, h * 0.24)), hudBottom = Math.min(h * 0.45, 200);
    let capY = bottom - 8;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const l = this.live[i];
      if (nowS > l.until || !anchor(l.key, this.v)) { this.drop(i); continue; }
      const dist = this.v.distanceTo(camera.position);
      this.v.project(camera);
      const onScreen = this.v.z > -1 && this.v.z < 1 && Math.abs(this.v.x) < 0.95 && this.v.y > -0.9 && this.v.y < 0.95;
      let x: number, y: number;
      if (onScreen) {
        const ax = (this.v.x * 0.5 + 0.5) * w, ay = (-this.v.y * 0.5 + 0.5) * h;
        x = Math.min(w - 140, Math.max(140, ax)); y = Math.min(bottom, Math.max(top, hudBottom + (l.el.offsetHeight || 40) + 10, ay));
        // pushed away from the speaker's head (safe band): no tail, so it never points at someone else
        l.el.classList.toggle('notail', Math.abs(y - ay) > 24 || Math.abs(x - ax) > 24);
        l.el.style.opacity = String(Math.max(0.55, Math.min(1, 1.4 - dist / 20)));
      } else { x = w / 2; y = capY - 30; capY -= 34; l.el.style.opacity = '1'; }
      if (onScreen === l.caption) { l.caption = !onScreen; l.el.classList.toggle('cap', l.caption); }
      l.el.style.left = `${x.toFixed(0)}px`; l.el.style.top = `${y.toFixed(0)}px`;
      if (nowS > l.until - 0.3) l.el.classList.add('fade');
    }
  }

  dispose(): void { this.clear(); this.root.remove(); }
}
