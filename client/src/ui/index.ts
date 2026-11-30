// UI root: builds all overlay widgets into #ui and updates them once per frame.

import './styles.css';
import type { Input } from '../player/input.ts';
import { Chat } from './chat.ts';
import { FullMap } from './fullmap.ts';
import type { UiHost } from './host.ts';
import { Hud } from './hud.ts';
import { Minimap } from './minimap.ts';
import { StartScreen } from './startScreen.ts';
import { TouchControls, isTouchDevice } from './touchControls.ts';

export class Ui {
  readonly start: StartScreen;
  readonly hud: Hud;
  readonly chat: Chat;
  readonly minimap: Minimap;
  readonly fullmap: FullMap;
  readonly touch: TouchControls | null;
  /** Container for additional overlay widgets (game-mode UI, interior panels...). */
  readonly root: HTMLElement;

  constructor(host: UiHost, input: Input, canvas: HTMLCanvasElement) {
    this.root = document.getElementById('ui')!;
    this.start = new StartScreen(host);
    this.hud = new Hud(host);
    this.chat = new Chat(host);
    this.minimap = new Minimap(host);
    this.fullmap = new FullMap(host);
    this.touch = isTouchDevice() ? new TouchControls(input, canvas, () => host.interact()) : null;
    this.root.append(this.hud.el, this.minimap.el, this.chat.el);
    if (this.touch) { this.root.append(this.touch.el); this.root.classList.add('touch-ui'); }
    this.root.append(this.fullmap.el, this.start.el, this.hud.attributionEl);

    host.bus.on('game:started', () => {
      this.start.hide(); this.hud.show(); this.chat.show(); this.minimap.show(); this.touch?.show();
    });
    host.bus.on('zone:loaded', ({ zone }) => this.hud.setAttribution(zone.attribution || '© OpenStreetMap contributors'));
  }

  update(dt: number, frameMs: number): void {
    this.hud.update(dt, frameMs);
    this.minimap.update(dt);
    this.fullmap.update(dt);
  }
}
