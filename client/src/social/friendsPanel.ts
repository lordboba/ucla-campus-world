// Small "people" list: every other player with where they are, a favourite star and a "Meet up" button.
// Pure data comes from friends.ts; this file is only the DOM.
import type { FriendMarker } from './friends.ts';
import { el, ensureSocialStyles } from './styles.ts';

export interface FriendsPanelOptions {
  parent: HTMLElement;
  onMeet: (id: string) => void;
  onToggleFavourite: (name: string) => void;
  /** Id currently followed by MeetUp (its button reads "Stop"). */
  following?: () => string | null;
}

export class FriendsPanel {
  readonly root: HTMLDivElement;
  private list: HTMLDivElement;
  private sig = '';

  constructor(private opts: FriendsPanelOptions) {
    ensureSocialStyles();
    this.root = el('div', 'so-root so-friends');
    this.root.appendChild(el('h3', undefined, 'People'));
    this.list = el('div');
    this.root.appendChild(this.list);
    this.list.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.meet) opts.onMeet(b.dataset.meet);
      else if (b.dataset.fav) opts.onToggleFavourite(b.dataset.fav);
    });
    opts.parent.appendChild(this.root);
  }

  /** Re-render when something visible changed (call at ~1 Hz with friendMarkers(...)). */
  render(markers: readonly FriendMarker[]): void {
    const following = this.opts.following?.() ?? null;
    const sig = markers.map((m) => `${m.id}|${m.label}|${m.detail}|${m.color}`).join('\n') + '#' + following;
    if (sig === this.sig) return;
    this.sig = sig;
    this.list.textContent = '';
    if (markers.length === 0) { this.list.appendChild(el('div', 'so-friends-empty', 'Nobody else is online right now.')); return; }
    for (const m of markers) {
      const row = el('div', 'so-friend');
      const dot = el('i'); dot.style.background = m.color;
      const text = el('div'); text.append(el('b', undefined, m.name), el('span', undefined, m.detail));
      const fav = el('button', 'so-btn', m.favourite ? '★' : '☆'); fav.type = 'button'; fav.dataset.fav = m.name; fav.title = m.favourite ? 'Remove favourite' : 'Add favourite';
      const meet = el('button', `so-btn${following === m.id ? ' so-primary' : ''}`, following === m.id ? 'Stop' : 'Meet up'); meet.type = 'button'; meet.dataset.meet = m.id;
      row.append(dot, text, fav, meet);
      this.list.appendChild(row);
    }
  }

  dispose(): void { this.root.remove(); }
}
