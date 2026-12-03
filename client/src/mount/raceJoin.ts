// Hedrick Grand Prix join-in (multiplayer): the invitation / gathering / results banner and the pure helpers behind
// it. The server side is the 'hedrick-race' lobby (server/src/quests/lobbies.ts, shared/quests/hedrickRace.ts);
// the vehicles feature (app/features/vehicles.ts) sends lobby:create / lobby:join / hr:finish and feeds the frames
// it receives through saneRaceFrame.
import type { HedrickRaceState, RaceEngine, S2CQuest } from '../../../shared/quests.ts';
import type { ZoneId } from '../../../shared/types.ts';

/** The join key: Y ("yes"). Unbound everywhere else in the game (V chat wheel, Z downshift, J quest board ...). */
export const RACE_JOIN_CODE = 'KeyY';
export const RACE_JOIN_KEY = 'Y';

export const ENGINE_LABEL: Record<RaceEngine, string> = { electric: 'Electric', v8: 'V8 6-speed' };
const ZONE_LABEL: Record<ZoneId, string> = { ucla: 'on campus', rosebowl: 'at the Rose Bowl', jrs: 'at Jackie Robinson Stadium' };

/** Whole seconds left until `at` (server clock), never negative. */
export function secondsLeft(at: number, serverNow: number): number {
  return Math.max(0, Math.ceil((at - serverNow) / 1000));
}

/** The invitation line: "<name> is starting a Hedrick Grand Prix! Press Y to join (10 s)". */
export function inviteLine(hostName: string, secs: number): string {
  return `${hostName || 'Someone'} is starting a Hedrick Grand Prix! Press ${RACE_JOIN_KEY} to join (${secs} s)`;
}

/** The small print under the invitation: the engine, and what joining from elsewhere does. */
export function inviteNote(engine: RaceEngine, myZone: ZoneId, indoors: boolean): string {
  const ride = `Everyone rides the ${ENGINE_LABEL[engine]} scooter.`;
  if (myZone !== 'ucla') return `${ride} You are ${ZONE_LABEL[myZone]}: joining takes you to the start line at Hedrick Hall.`;
  if (indoors) return `${ride} Joining takes you outside to the start line at Hedrick Hall.`;
  return `${ride} Joining takes you to the start line at Hedrick Hall.`;
}

/** The gathering line for racers already in: "Grand Prix grid: 3 racers, forms in 7 s". */
export function gatherLine(racers: number, secs: number, host: boolean): string {
  const who = racers === 1 ? '1 racer' : `${racers} racers`;
  return host ? `Waiting for racers to join your Grand Prix: ${who}, starting in ${secs} s` : `You're in! Grand Prix grid: ${who}, starting in ${secs} s`;
}

/** "72.8 s", or "DNF" for a racer who did not finish. */
export function fmtRaceMs(ms: number | null): string {
  return ms === null ? 'DNF' : `${(ms / 1000).toFixed(1)} s`;
}

/** "1. Ann 72.8 s, 2. You 75.0 s, 3. Cy DNF" (the server ranks the humans; AI rivals are not in it). */
export function resultsLine(ranking: readonly { id: string; ms: number | null }[], nameOf: (id: string) => string, me: string | null): string {
  return ranking.map((r, i) => `${i + 1}. ${r.id === me ? 'You' : nameOf(r.id) || 'Racer'} ${fmtRaceMs(r.ms)}`).join(', ');
}

// ---------------------------------------------------------------- server frames (defensive shape checks)
type Rec = Record<string, unknown>;
const obj = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const engine = (v: unknown): v is RaceEngine => v === 'electric' || v === 'v8';
const zone = (v: unknown): v is ZoneId => v === 'ucla' || v === 'rosebowl' || v === 'jrs';

function raceState(v: unknown): v is HedrickRaceState {
  return obj(v) && (v.phase === 'lobby' || v.phase === 'racing' || v.phase === 'ended') && obj(v.config) && engine(v.config.engine)
    && fin(v.joinClosesAt) && fin(v.startAt) && (v.hostId === null || str(v.hostId))
    && Array.isArray(v.players) && v.players.every((p) => obj(p) && str(p.id) && fin(p.slot) && (p.finishMs === null || fin(p.finishMs)) && typeof p.left === 'boolean')
    && (v.ranking === undefined || (Array.isArray(v.ranking) && v.ranking.every((r) => obj(r) && str(r.id) && (r.ms === null || fin(r.ms)))));
}

export type RaceFrame = Extract<S2CQuest, { t: 'hr:invite' | 'hr:invite-end' | 'hr:state' | 'hr:event' }>;

/** True for a well-formed hr:* frame (anything else, or a malformed one, is ignored by the race). */
export function saneRaceFrame(msg: unknown): msg is RaceFrame {
  if (!obj(msg)) return false;
  switch (msg.t) {
    case 'hr:invite':
      return str(msg.lobbyId) && str(msg.hostId) && typeof msg.hostName === 'string' && zone(msg.hostZone) && engine(msg.engine) && fin(msg.closesAt) && fin(msg.serverTime);
    case 'hr:invite-end': return str(msg.lobbyId) && (msg.reason === 'started' || msg.reason === 'cancelled');
    case 'hr:state': return str(msg.lobbyId) && raceState(msg.state) && fin(msg.serverTime);
    case 'hr:event': {
      const e = msg.event;
      if (!str(msg.lobbyId) || !obj(e)) return false;
      switch (e.t) {
        case 'joined': case 'left': return str(e.id);
        case 'host': return e.id === null || str(e.id);
        case 'grid': return fin(e.startAt) && Array.isArray(e.slots);
        case 'finished': return str(e.id) && fin(e.ms) && fin(e.place);
        case 'rejected': return str(e.id) && typeof e.reason === 'string';
        case 'ended': return Array.isArray(e.ranking);
        default: return false;
      }
    }
    default: return false;
  }
}

/** lobby:state null: we are out of whatever lobby we were in (a Grand Prix sends it after the result, or when it is called off). */
export function isLobbyCleared(msg: unknown): boolean {
  return obj(msg) && msg.t === 'lobby:state' && msg.lobby === null;
}

// ---------------------------------------------------------------- the banner
export interface BannerButton { id: string; label: string; primary?: boolean }

/**
 * Top-centre banner for the invitation (with a big tappable Join button for touch screens), the gathering countdown
 * and the results. Plain DOM; text is always set with textContent.
 */
export class RaceBanner {
  readonly el: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly note: HTMLDivElement;
  private readonly row: HTMLDivElement;
  private buttonsKey = '';
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  /** Which banner is up ('' = none); the feature uses it to know what to refresh. */
  mode: '' | 'invite' | 'gather' | 'result' = '';

  constructor(private readonly onButton: (id: string) => void) {
    const el = document.createElement('div');
    el.className = 'race-join-banner';
    el.style.cssText = 'position:fixed;left:50%;top:64px;transform:translateX(-50%);z-index:45;display:none;flex-direction:column;align-items:center;gap:6px;'
      + 'max-width:min(560px,94vw);padding:10px 16px 12px;border-radius:14px;background:rgba(17,20,34,0.93);border:2px solid rgba(240,56,255,0.6);'
      + 'box-shadow:0 14px 36px rgba(0,0,0,0.55);color:#f3f6fa;font:600 14px/1.35 system-ui,-apple-system,sans-serif;text-align:center;pointer-events:auto;';
    this.title = document.createElement('div');
    this.title.style.cssText = 'font-weight:800;font-size:15.5px;color:#ffd100;';
    this.note = document.createElement('div');
    this.note.style.cssText = 'font-size:12.5px;color:#c3cddb;font-weight:500;';
    this.row = document.createElement('div');
    this.row.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:2px;';
    el.append(this.title, this.note, this.row);
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest('[data-race-btn]') as HTMLElement | null;
      if (b?.dataset.raceBtn) { e.preventDefault(); e.stopPropagation(); this.onButton(b.dataset.raceBtn); }
    });
    el.addEventListener('pointerdown', (e) => e.stopPropagation()); // taps on the banner never steer the camera
    this.el = el;
    document.body.appendChild(el);
  }

  show(mode: RaceBanner['mode'], title: string, note: string, buttons: readonly BannerButton[], autoHideMs = 0): void {
    if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
    this.mode = mode;
    if (this.title.textContent !== title) this.title.textContent = title;
    if (this.note.textContent !== note) this.note.textContent = note;
    this.note.style.display = note ? '' : 'none';
    const key = buttons.map((b) => `${b.id}:${b.label}`).join('|');
    if (key !== this.buttonsKey) {
      this.buttonsKey = key;
      this.row.replaceChildren(...buttons.map((b) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.raceBtn = b.id;
        btn.textContent = b.label;
        btn.style.cssText = b.primary
          ? 'min-height:40px;padding:8px 18px;border-radius:10px;border:0;background:#f038ff;color:#fff;font:800 14px system-ui,-apple-system,sans-serif;cursor:pointer;touch-action:manipulation;'
          : 'min-height:40px;padding:8px 14px;border-radius:10px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#fff;font:600 13px system-ui,-apple-system,sans-serif;cursor:pointer;touch-action:manipulation;';
        return btn;
      }));
    }
    this.row.style.display = buttons.length ? 'flex' : 'none';
    this.el.style.display = 'flex';
    if (autoHideMs > 0) this.hideTimer = setTimeout(() => this.hide(), autoHideMs);
  }

  hide(): void {
    if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
    this.mode = '';
    this.el.style.display = 'none';
  }
}
