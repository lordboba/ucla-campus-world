// Quick-chat phrases and world ping markers (pure model): phrase formatting, nearest landmark, client-side rate
// limiting and marker lifetimes. pingMarkers.ts renders the beacons.
import { SOCIAL_LIMITS, TokenBucket, isPlaceRef, quickChatTakesArg, sanitizeSocialText, type C2SSocial, type QuickChatId, type S2CSocial, type Vec3Tuple } from '../../../shared/social.ts';
import type { ZoneId } from '../../../shared/types.ts';

export interface QuickChatDef { id: QuickChatId; label: string; glyph: string; /** Places a world marker at the sender. */ marker: boolean }
export const QUICK_CHATS: readonly QuickChatDef[] = [
  { id: 'over-here', label: 'Over here!', glyph: 'Here', marker: true },
  { id: 'follow-me', label: 'Follow me', glyph: 'Go', marker: true },
  { id: 'nice-swing', label: 'Nice swing!', glyph: 'Nice', marker: false },
  { id: 'race-you', label: 'Race you to…', glyph: 'Race', marker: false },
  { id: 'meet-at', label: 'Meet at…', glyph: 'Meet', marker: true },
  { id: 'gg', label: 'GG', glyph: 'GG', marker: false },
  { id: 'go-bruins', label: 'Go Bruins!', glyph: 'Go B', marker: false },
];

/**
 * The line shown in bubbles for a quick-chat. `placeName` is the place of race-you / meet-at as THIS client resolved
 * it from the frame's place reference (PingModel.resolvePlace) — never text taken from the wire.
 */
export function formatQuickChat(id: QuickChatId, placeName?: string | null): string {
  const place = quickChatTakesArg(id) ? sanitizeSocialText(placeName ?? '', SOCIAL_LIMITS.argMaxLen) : '';
  switch (id) {
    case 'over-here': return 'Over here!';
    case 'follow-me': return 'Follow me';
    case 'nice-swing': return 'Nice swing!';
    case 'race-you': return place ? `Race you to ${place}!` : 'Race you!';
    case 'meet-at': return place ? `Meet at ${place}` : 'Meet up here';
    case 'gg': return 'GG';
    case 'go-bruins': return 'Go Bruins!';
  }
}

export interface NamedPlace { name: string; zone: ZoneId; x: number; z: number; landmark?: boolean; /** Place reference sent on the wire (shared/social.ts placeRef). */ ref?: string }
/**
 * Nearest named place for "Meet at <nearest landmark>": landmarks within `landmarkBias` times the distance of the
 * nearest ordinary place win (a famous spot 80 m away beats an anonymous cafe 60 m away).
 */
export function nearestLandmark(places: readonly NamedPlace[], zone: ZoneId, x: number, z: number, maxDist = 400, landmarkBias = 1.6): NamedPlace | null {
  let best: NamedPlace | null = null, bestScore = Infinity;
  for (const p of places) {
    if (p.zone !== zone || !p.name) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d > maxDist) continue;
    const score = p.landmark ? d / landmarkBias : d;
    if (score < bestScore) { best = p; bestScore = score; }
  }
  return best;
}

/** Named places from pois.json entries and / or buildings (anything with { name, zone, pos } or { name, center }). */
export function placesFromPois(pois: readonly { name?: string; zone: ZoneId; pos: readonly [number, number]; landmark?: boolean }[]): NamedPlace[] {
  const out: NamedPlace[] = [];
  for (const p of pois) if (p.name) out.push(p.landmark ? { name: p.name, zone: p.zone, x: p.pos[0], z: p.pos[1], landmark: true } : { name: p.name, zone: p.zone, x: p.pos[0], z: p.pos[1] });
  return out;
}

/** Wire form of an interior id for the `space` field of a ping (null outdoors). */
export function pingSpaceId(interior: string | null | undefined): string | null {
  return interior ? interior.replace(/[^A-Za-z0-9_:\/.\-#]/g, '_').slice(0, SOCIAL_LIMITS.seatIdMaxLen) : null;
}

export interface PingMarker { id: number; from: string; name: string; zone: ZoneId; /** Interior the position is in (null = outdoors). */ space: string | null; p: Vec3Tuple; text: string; bornMs: number; dieMs: number; color: string }

/**
 * Client-side ping state: builds outgoing frames (rate limited with the same bucket as the server, so the UI can
 * grey the button out instead of being denied) and keeps the list of live world markers.
 */
export class PingModel {
  readonly markers: PingMarker[] = [];
  private bucket = new TokenBucket(SOCIAL_LIMITS.pingBurst, SOCIAL_LIMITS.pingRefillMs);
  private nextId = 1;
  static readonly MAX_MARKERS = 8;
  /**
   * Name of the place a reference ('l:…' / 'b:…' / 'p:…') points at in `zone`, from this client's own world data;
   * null when unknown (the phrase is then shown without a place). Set by the integrator.
   */
  resolvePlace: (ref: string, zone: ZoneId) => string | null = () => null;
  /** The place name of a ping frame as this client knows it (null: no reference / unknown place). */
  placeNameOf(msg: { arg?: string; zone: ZoneId }): string | null { return isPlaceRef(msg.arg) ? this.resolvePlace(msg.arg, msg.zone) : null; }

  /** ms until the next ping may be sent (0 = now). */
  cooldownMs(nowMs: number): number { return this.bucket.waitMs(nowMs); }

  /**
   * Build the frame for a quick-chat (null when rate limited). `pos` is the sender's position for marker phrases,
   * `interior` the interior that position is in (null / omitted outdoors), `arg` a place reference (placeRef).
   */
  compose(id: QuickChatId, nowMs: number, pos?: Vec3Tuple, arg?: string, interior?: string | null): Extract<C2SSocial, { t: 'social:ping' }> | null {
    if (!this.bucket.take(nowMs)) return null;
    const def = QUICK_CHATS.find((q) => q.id === id);
    const out: Extract<C2SSocial, { t: 'social:ping' }> = { t: 'social:ping', phrase: id };
    if (quickChatTakesArg(id) && isPlaceRef(arg)) out.arg = arg;   // a place reference, never text
    if (def?.marker && pos && pos.every(Number.isFinite)) {
      out.p = [pos[0], pos[1], pos[2]];
      const sp = pingSpaceId(interior); if (sp) out.space = sp;
    }
    return out;
  }
  /** A bare world marker (no phrase), e.g. from a map click. */
  composeMarker(nowMs: number, pos: Vec3Tuple, interior?: string | null): Extract<C2SSocial, { t: 'social:ping' }> | null {
    if (!pos.every(Number.isFinite) || !this.bucket.take(nowMs)) return null;
    const out: Extract<C2SSocial, { t: 'social:ping' }> = { t: 'social:ping', p: [pos[0], pos[1], pos[2]] };
    const sp = pingSpaceId(interior); if (sp) out.space = sp;
    return out;
  }

  /**
   * Register an incoming (or locally echoed) ping. Returns the marker when it carries a position in `viewerZone`
   * and — when `viewerInterior` is passed (null = outdoors) — in the same interior: interiors have their own
   * coordinate space, so a beacon from inside a building must not appear outdoors (or the reverse).
   */
  receive(msg: Extract<S2CSocial, { t: 'social:ping' }>, nowMs: number, viewerZone: ZoneId, color = '#ffd100', viewerInterior?: string | null): PingMarker | null {
    if (!msg.p || msg.zone !== viewerZone) return null;
    if (!Array.isArray(msg.p) || msg.p.length !== 3 || !msg.p.every(Number.isFinite)) return null;
    const space = typeof msg.space === 'string' && msg.space ? msg.space : null;
    if (viewerInterior !== undefined && space !== pingSpaceId(viewerInterior)) return null;
    // one marker per sender: a new ping replaces the old one
    for (let i = this.markers.length - 1; i >= 0; i--) if (this.markers[i].from === msg.from) this.markers.splice(i, 1);
    const m: PingMarker = { id: this.nextId++, from: msg.from, name: sanitizeSocialText(msg.name, 24), zone: msg.zone, space, p: [msg.p[0], msg.p[1], msg.p[2]],
      text: msg.phrase ? formatQuickChat(msg.phrase, this.placeNameOf(msg)) : 'Ping', bornMs: nowMs, dieMs: nowMs + SOCIAL_LIMITS.pingLifetimeMs, color };
    this.markers.push(m);
    while (this.markers.length > PingModel.MAX_MARKERS) this.markers.shift();
    return m;
  }

  /** Drop expired markers (and all markers of other zones / interiors when the viewer travelled). */
  update(nowMs: number, viewerZone?: ZoneId, viewerInterior?: string | null): void {
    if (this.markers.length === 0) return;
    const space = viewerInterior === undefined ? undefined : pingSpaceId(viewerInterior);
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      if (m.dieMs <= nowMs || (viewerZone !== undefined && m.zone !== viewerZone) || (space !== undefined && m.space !== space)) this.markers.splice(i, 1);
    }
  }
  clear(): void { this.markers.length = 0; }
}

/** 0..1 life fraction and a pulse value for rendering a marker. */
export function pingPhase(m: Pick<PingMarker, 'bornMs' | 'dieMs'>, nowMs: number): { life: number; alpha: number; pulse: number } {
  const life = Math.max(0, Math.min(1, (nowMs - m.bornMs) / (m.dieMs - m.bornMs)));
  const alpha = Math.min(1, life * 12) * Math.min(1, (1 - life) * 4);
  const pulse = ((nowMs - m.bornMs) % 1200) / 1200;
  return { life, alpha, pulse };
}
