// Guide bar: arrow + text + distance for the current guidance step (state.guide).
// Unlike the HUD compass it also works indoors ("Go to floor 3, room 3400 —
// elevator or stairs"). While it is visible the compass keeps only its heading
// (see gameplay.css: #ui.gp-guiding).

import { bearingDeg, wrapAngle, yawToBearingDeg } from '../core/math.ts';
import type { Guide } from '../core/events.ts';
import { formatDistance } from '../game/waypoints.ts';
import { h, setText } from './dom.ts';

export interface GuideBarHost {
  readonly state: { guide: Guide | null; pos: [number, number, number]; waypoint: { rush?: boolean } | null };
  cameraYaw(): number;
}

export class GuideBar {
  readonly el: HTMLElement;
  private arrow: SVGElement;
  private text = h('span', { class: 'gp-guide-text' });
  private dist = h('span', { class: 'gp-guide-dist' });
  private clearBtn: HTMLButtonElement;
  private acc = 1;
  private shown = false;

  constructor(private host: GuideBarHost, onClear: () => void) {
    const ns = 'http://www.w3.org/2000/svg';
    this.arrow = document.createElementNS(ns, 'svg');
    this.arrow.setAttribute('viewBox', '-12 -12 24 24');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M0 -10 L7 8 L0 4 L-7 8 Z'); p.setAttribute('fill', '#ffd100'); p.setAttribute('stroke', '#0f1c2c'); p.setAttribute('stroke-width', '1.2');
    this.arrow.append(p);
    this.clearBtn = h('button', { type: 'button', class: 'gp-guide-clear', title: 'Clear waypoint', 'aria-label': 'Clear waypoint', onclick: onClear }, '×');
    this.el = h('div', { class: 'gp-guide hidden', id: 'guide-bar' }, this.arrow as unknown as HTMLElement, this.text, this.dist, this.clearBtn);
  }

  get visible(): boolean { return this.shown; }

  update(dt: number): void {
    const s = this.host.state, g = s.guide;
    if (!!g !== this.shown) { this.shown = !!g; this.el.classList.toggle('hidden', !g); this.acc = 1; }
    if (!g) return;
    const d = Math.hypot(g.x - s.pos[0], g.z - s.pos[2]);
    const still = g.arrived || d < 0.8;
    if (!still) {
      const rel = wrapAngle(((bearingDeg(s.pos[0], s.pos[2], g.x, g.z) - yawToBearingDeg(this.host.cameraYaw())) * Math.PI) / 180);
      this.arrow.style.transform = `rotate(${rel}rad)`;
    }
    this.acc += dt;
    if (this.acc < 0.15) return;
    this.acc = 0;
    this.arrow.style.visibility = still ? 'hidden' : 'visible';
    setText(this.text, g.text);
    setText(this.dist, g.arrived ? '' : formatDistance(d));
    this.el.classList.toggle('arrived', g.arrived);
    this.clearBtn.classList.toggle('hidden', !!s.waypoint?.rush);
  }
}
