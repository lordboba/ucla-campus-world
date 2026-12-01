// HUD: location box (zone / building, coordinates, players, FPS toggle),
// interaction prompt, toasts, heading + waypoint compass, attribution.

import { bearingDeg, bearingToCompass, wrapAngle, xzToLonLat, yawToBearingDeg } from '../core/math.ts';
import { h, setText } from './dom.ts';
import { addHudButton } from './hudButtons.ts';
import type { UiHost } from './host.ts';

export class Hud {
  readonly el: HTMLElement;
  private zoneEl = h('div', { class: 'zone' });
  private coordEl = h('div', { class: 'dim' });
  private netEl = h('div', {});
  private fpsEl = h('div', { class: 'dim hud-fps hidden' });
  private promptEl = h('div', { class: 'prompt hidden', id: 'prompt' });
  private toasts = h('div', { class: 'toasts' });
  private headingEl = h('span', { class: 'heading' }, 'N');
  private wpEl = h('span', { class: 'wp' });
  private arrow: SVGElement;
  private attribution = h('div', { class: 'attribution', id: 'attribution' });
  private showFps = false;
  private acc = 0;

  constructor(private host: UiHost) {
    const svgNs = 'http://www.w3.org/2000/svg';
    this.arrow = document.createElementNS(svgNs, 'svg');
    this.arrow.setAttribute('viewBox', '-12 -12 24 24');
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', 'M0 -10 L7 8 L0 4 L-7 8 Z'); path.setAttribute('fill', '#ffd100'); path.setAttribute('stroke', '#0f1c2c'); path.setAttribute('stroke-width', '1.2');
    this.arrow.append(path);
    this.arrow.classList.add('hidden');

    const info = h('div', { class: 'hud-info', id: 'hud-info' }, this.zoneEl, this.coordEl, this.netEl, this.fpsEl);
    // Buttons go through ui/hudButtons.ts so phone-portrait screens get a compact row: Map stays, FPS (and
    // whatever features add with narrow: 'more') folds into the "..." dropdown.
    const buttons = h('div', { class: 'hud-buttons' });
    addHudButton(h('button', { type: 'button', id: 'fps-toggle', title: 'Toggle FPS (F3)', onclick: () => this.toggleFps() }, 'FPS'), { narrow: 'more', root: buttons });
    addHudButton(h('button', { type: 'button', id: 'map-toggle', title: 'Map (M)', onclick: () => host.bus.emit('ui:map', { open: true }) }, 'Map'), { narrow: 'row', root: buttons });
    const compass = h('div', { class: 'compass', id: 'compass' }, this.headingEl, this.arrow as unknown as HTMLElement, this.wpEl);
    const help = h('div', { class: 'help' }, 'WASD move · Shift run · Space jump · hold Q / right mouse: swing (outdoors) · E interact · Enter chat · M map · F3 FPS');
    this.setAttribution('© OpenStreetMap contributors');
    this.el = h('div', { class: 'hud hidden' }, h('div', { class: 'hud-left' }, info, buttons), compass, this.toasts, this.promptEl, help);
    this.promptEl.addEventListener('click', () => host.interact());

    host.bus.on('interact:focus', ({ target }) => {
      this.promptEl.classList.toggle('hidden', !target);
      if (target) this.promptEl.replaceChildren(h('kbd', {}, 'E'), target.prompt);
    });
    host.bus.on('ui:toast', ({ text, ms }) => this.toast(text, ms));
    host.bus.on('net:error', ({ message }) => this.toast(`Server: ${message}`));
    window.addEventListener('keydown', (e) => { if (e.code === 'F3') { e.preventDefault(); this.toggleFps(); } });
  }

  /** The attribution element lives outside .hud so it is visible on the start screen too. */
  get attributionEl(): HTMLElement { return this.attribution; }

  setAttribution(text: string): void {
    this.attribution.replaceChildren(
      h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, text.includes('OpenStreetMap') ? text : `© OpenStreetMap contributors · ${text}`),
    );
  }

  show(): void { this.el.classList.remove('hidden'); }
  toggleFps(): void { this.showFps = !this.showFps; this.fpsEl.classList.toggle('hidden', !this.showFps); }

  toast(text: string, ms = 3200): void {
    const el = h('div', { class: 'toast' }, text);
    this.toasts.append(el);
    while (this.toasts.childElementCount > 4) this.toasts.firstElementChild!.remove();
    setTimeout(() => el.remove(), ms);
  }

  update(dt: number, frameMs: number): void {
    // compass arrow every frame (cheap); text at ~6 Hz
    const s = this.host.state, camYaw = this.host.cameraYaw();
    const wp = s.waypoint && s.waypoint.zone === s.zone && !s.interior ? s.waypoint : null;
    if (wp) {
      const rel = wrapAngle(((bearingDeg(s.pos[0], s.pos[2], wp.x, wp.z) - yawToBearingDeg(camYaw)) * Math.PI) / 180);
      this.arrow.style.transform = `rotate(${rel}rad)`;
    }
    this.acc += dt;
    if (this.acc < 0.16) return;
    this.acc = 0;
    const zone = this.host.currentZone();
    const where = s.interior ? s.indoorLabel : s.nearBuilding;
    this.zoneEl.replaceChildren(zone?.name ?? '…', ...(where ? [' · ', h('b', {}, where)] : []));
    if (s.interior) setText(this.coordEl, s.indoorNote ?? (s.floor !== null ? 'Indoors · procedural interior' : 'On the bus'));
    else if (zone) {
      const ll = xzToLonLat(s.pos[0], s.pos[2], zone.origin);
      setText(this.coordEl, `x ${s.pos[0].toFixed(0)}  z ${s.pos[2].toFixed(0)}  ·  ${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)}`);
    }
    const others = Math.max(0, s.players.size - 1);
    const label = s.netStatus === 'online' ? `Online · ${others + 1} player${others ? 's' : ''}${s.pingMs >= 0 ? ` · ${s.pingMs} ms` : ''}`
      : s.netStatus === 'connecting' ? 'Connecting…' : 'Offline · single player';
    setText(this.netEl, label);
    const netClass = `net-${s.netStatus}`;
    if (this.netEl.className !== netClass) this.netEl.className = netClass;
    if (this.showFps) setText(this.fpsEl, `${s.fps.toFixed(0)} fps · ${frameMs.toFixed(1)} ms`);
    setText(this.headingEl, bearingToCompass(yawToBearingDeg(camYaw)));
    this.arrow.classList.toggle('hidden', !wp);
    setText(this.wpEl, wp ? `${wp.label} · ${Math.hypot(wp.x - s.pos[0], wp.z - s.pos[2]).toFixed(0)} m` : '');
  }
}
