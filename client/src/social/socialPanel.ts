// "Social" panel: quick-chat phrases, a world ping, the people list (FriendsPanel) and shortcuts to the emote wheel,
// the look editor and photo mode. DOM only; everything it does goes through the callbacks.
import { QUICK_CHATS } from './pings.ts';
import { FriendsPanel } from './friendsPanel.ts';
import type { FriendMarker } from './friends.ts';
import type { QuickChatId } from '../../../shared/social.ts';
import { el, ensureSocialStyles } from './styles.ts';

export interface SocialPanelOptions {
  parent: HTMLElement;
  onQuickChat: (id: QuickChatId) => void;
  onPing: () => void;
  onEmotes: () => void;
  onLook: () => void;
  onPhoto: () => void;
  onMeet: (id: string) => void;
  onToggleFavourite: (name: string) => void;
  following: () => string | null;
  /** Offer the preset quick-chat phrases, the ping and the emote wheel (shared/social.ts SOCIAL_PRESETS_ENABLED). Default true. */
  presets?: boolean;
  /** Called when the panel opens or closes. */
  onOpenChange?: (open: boolean) => void;
}

export class SocialPanel {
  readonly root: HTMLDivElement;
  readonly friends: FriendsPanel;
  private opened = false;

  constructor(private opts: SocialPanelOptions) {
    ensureSocialStyles();
    const root = this.root = el('div', 'so-root so-panel so-hidden');
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Social');
    const btn = (label: string, act: string, fn: () => void, cls = 'so-btn'): HTMLButtonElement => {
      const b = el('button', cls, label); b.type = 'button'; b.dataset.act = act;
      b.addEventListener('click', fn);
      return b;
    };
    const head = el('div', 'so-panel-head');
    head.append(el('b', undefined, 'Social'), btn('Close', 'close', () => this.setOpen(false)));
    const quick = el('div', 'so-panel-row so-quick');
    for (const q of QUICK_CHATS) quick.appendChild(btn(q.label, `quick-${q.id}`, () => opts.onQuickChat(q.id)));
    quick.appendChild(btn('Ping here', 'ping', () => opts.onPing()));
    const you = el('div', 'so-panel-row');
    const presets = opts.presets ?? true;
    if (presets) you.append(btn('Emotes', 'emotes', () => { this.setOpen(false); opts.onEmotes(); }));
    you.append(
      btn('Character look', 'look', () => { this.setOpen(false); opts.onLook(); }),
      btn('Photo mode', 'photo', () => { this.setOpen(false); opts.onPhoto(); }));
    root.append(head, el('h3', undefined, 'You'), you);
    if (presets) root.append(el('h3', undefined, 'Quick chat'), quick);
    root.append(el('h3', undefined, 'People'));
    this.friends = new FriendsPanel({ parent: root, onMeet: opts.onMeet, onToggleFavourite: opts.onToggleFavourite, following: opts.following });
    root.appendChild(el('div', 'so-panel-note', 'Meet up puts a waypoint on a player and follows them. Favourites are saved on this device.'));
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.setOpen(false); } });
    opts.parent.appendChild(root);
  }

  get isOpen(): boolean { return this.opened; }
  setOpen(open: boolean): void {
    if (open === this.opened) return;
    this.opened = open;
    this.root.classList.toggle('so-hidden', !open);
    this.opts.onOpenChange?.(open);
  }
  toggle(): void { this.setOpen(!this.opened); }
  /** Refresh the people list (call at ~1 Hz while open). */
  render(markers: readonly FriendMarker[]): void { if (this.opened) this.friends.render(markers); }
}
