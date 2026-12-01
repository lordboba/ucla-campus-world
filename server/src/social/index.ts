// Social relay (emotes, quick-chat pings, appearance, sitting): the transport-independent glue between the Hub
// and the pure reducer `SocialRoom` (shared/social.ts), which does the validation limits, the rate limits and
// the seat bookkeeping. Everything here is cosmetic; the server is authoritative for seat occupancy only.
//
// INTEREST (like snapshots, which only list the receiver's zone):
//   - emote STARTS and pings / quick-chats go to the players in the sender's zone only;
//   - emote CANCELS, appearance and seats go to everybody (rare and tiny; they are state other clients keep, so
//     nobody is left with a stale dance or a seat that looks taken);
//   - a player who joins or changes zone gets `social:state` (everybody's look, seat and running looped emote).
import { SOCIAL_PRESETS_ENABLED, SocialRoom, isC2SSocialType, parseC2SSocial, type S2CSocial } from '../../../shared/social.ts';
import type { PlayerState, S2C } from '../../../shared/types.ts';

export { isC2SSocialType };

export interface SocialHost {
  send(playerId: string, msg: S2C): void;
  /** Send to the joined players for which `filter(playerId)` holds (all of them without a filter). */
  broadcast(msg: S2C, filter?: (playerId: string) => boolean): void;
  getPlayer(playerId: string): PlayerState | null;
  now(): number;
}

export class SocialService {
  readonly room = new SocialRoom();
  constructor(private readonly host: SocialHost) {}

  /** A decoded frame whose `t` is a social type, from a joined player. */
  onRaw(playerId: string, raw: unknown): void {
    const player = this.host.getPlayer(playerId);
    if (!player) return;
    const t = (raw as { t?: unknown }).t;
    if (!SOCIAL_PRESETS_ENABLED && (t === 'social:emote' || t === 'social:ping')) return this.host.send(playerId, { t: 'social:denied', what: denied(t), reason: 'invalid' });
    const msg = parseC2SSocial(raw);
    if (!msg) return this.host.send(playerId, { t: 'social:denied', what: denied((raw as { t?: unknown }).t), reason: 'invalid' });
    const out = this.room.handle(playerId, player.name, player.zone, msg, this.host.now());
    for (const b of out.broadcast) this.relay(b, player);
    for (const r of out.reply) this.host.send(playerId, r);
  }

  private relay(b: S2CSocial, sender: PlayerState): void {
    const zoneOnly = b.t === 'social:ping' || (b.t === 'social:emote' && b.id !== null);
    if (!zoneOnly) return this.host.broadcast(b);
    const zone = sender.zone;
    this.host.broadcast(b, (id) => this.host.getPlayer(id)?.zone === zone);
  }

  /** Right after 'welcome', and whenever the player arrives in another zone. */
  sendState(playerId: string): void {
    const snap = this.room.snapshotFor(playerId);
    if (snap.t === 'social:state' && snap.players.length > 0) this.host.send(playerId, snap);
  }

  /** Disconnect: frees the seat. */
  onLeave(playerId: string): void { for (const b of this.room.leave(playerId)) this.host.broadcast(b); }
}

function denied(t: unknown): 'emote' | 'ping' | 'appearance' | 'sit' {
  return t === 'social:ping' ? 'ping' : t === 'social:appearance' ? 'appearance' : t === 'social:sit' ? 'sit' : 'emote';
}
