// social feature — wires client/src/social (emotes, sitting, preset quick-chat + pings + their bubbles, character look,
// photo mode, friends on the map) into the real game. Protocol: shared/social.ts (server: server/src/social).
//
//   EMOTES        hold T (mouse picks, release) or the menu's "Emote" entry (Activities); poses are blended on
//                 top of the real Avatar (local + remote) after Game's own avatar updates; movement cancels.
//   SITTING       E on a bench / picnic table / seating set of the POI layer (exactly the props that are drawn) and
//                 on classroom chairs (RoomScene.layout.seats); move / jump to stand. Seat occupancy is the server's.
//   QUICK CHAT    hold V (wheel) or the Social panel; X = world ping where you look. Preset phrases only (there is
//                 no typed chat): bubbles over avatars, beacons in the world and dots on the minimap.
//                 Emotes, quick chat and pings are behind ONE flag: SOCIAL_PRESETS_ENABLED (shared/social.ts).
//   LOOK          ONE wardrobe with the quests feature: the look editor (colours, outfit, hats, glasses, bag) is
//                 opened from the menu, the Social panel and the quests Wardrobe; quest-reward hats ("acc-*") stay
//                 the quests accessory slot (drawn by its CosmeticsLayer, sent in PlayerState.cos) - picking one in
//                 the editor equips it there, picking a free hat takes it off, and the reverse.
//   PHOTO MODE    P (outside classrooms, where P is the photo viewer), the menu or the Social panel.
//   FRIENDS       names on the minimap / full map (ui overlays), people list with favourites and "Meet up".
//
// Base hooks used: bus 'net:social' (net/client.ts), RemotePlayers.avatarGroup, Avatar.frozen, Input.lookFrozen,
// Minimap.overlays / FullMap.layers, QuestUi option onOpenLook. Service: socialService(ctx). Tests: __game.social.
import * as THREE from 'three';
import type { Poi, ZoneId } from '../../../../shared/types.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { landmarkSeats } from '../../world/venues.ts';
import { Avatar } from '../../player/avatar.ts';
import { isTyping } from '../../player/input.ts';
import { addHudButton } from '../../ui/hudButtons.ts';
import { h } from '../../ui/dom.ts';
import { keyHint } from '../../ui/touchControls.ts';
import { ENTRY_FLOOR, FLOOR_H } from '../../interior/plan.ts';
import { PROP_STRIDE } from '../../pois/plan.ts';
import {
  APPEARANCE_STORAGE_KEY, AppearanceEditor, BubbleRenderer, EMOTES, EMOTE_IDS, Favourites, MeetUp, PhotoMode, PingMarkers, QUICK_CHATS, RadialWheel,
  SEAT_REACH, SocialSystem, bindWheelHoldKey, encodeAppearance, findRig, friendMarkers, isEmoteId, isRewardPiece, labelledMarkers,
  loadAppearance, nearestLandmark, outfitMeshCount, pingPhase, quickChatTakesArg, randomAppearance, removeAppearance, safeLocalStorage, sanitizeAppearance,
  saveAppearance, seatedTransform, seatsFromPois, selectSeat, standUpPosition,
  type Appearance, type EmoteId, type FriendMarker, type NamedPlace, type QuickChatId, type Seat, type WorldLookup,
} from '../../social/index.ts';
import { SocialPanel } from '../../social/socialPanel.ts';
import { audioService } from './audio.ts';
import { SOCIAL_PRESETS_ENABLED, placeRef } from '../../../../shared/social.ts';
import type { AppContext } from '../context.ts';
import { landmarkList } from './interiorsPlus.ts';
import { poisService } from './pois.ts';
import { questsService } from './quests.ts';

export interface SocialService {
  readonly system: SocialSystem;
  readonly photo: PhotoMode;
  readonly favourites: Favourites;
  /** Open the character look editor (also used by the quests Wardrobe). */
  openLook(): void;
  openPanel(): void;
  eightClap(): boolean;
  /** The local player's look (reward hats included). */
  look(): Appearance;
  /** Seats of the space the player is in right now. */
  seats(): readonly Seat[];
}
export const socialService = (ctx: AppContext): SocialService | undefined => ctx.services.get('social') as SocialService | undefined;

const ZONE_NAMES: Record<string, string> = { ucla: 'UCLA campus', rosebowl: 'the Rose Bowl', jrs: 'Jackie Robinson Stadium' };
const LS_COLOR = 'ucw.color';   // ui/startScreen.ts: the start screen's colour is the look's main colour

export function register(ctx: AppContext): void {
  const { game, campus } = ctx;
  const s = game.state;
  const toast = (text: string, ms = 2400): void => game.bus.emit('ui:toast', { text, ms });
  const storage = safeLocalStorage();

  // ------------------------------------------------------------------ system
  /** Interiors and walk-in rooms have their own coordinates: one id per coordinate space (seats, ping `space`). */
  const spaceId = (): string | null => (s.room ? `${s.interior ?? '-'}/r/${s.room}` : s.interior);
  const social = new SocialSystem({
    send: (m) => { game.net.send(m); },
    serverNow: () => game.net.serverNow(),
    localId: () => s.playerId,
    localAvatar: () => game.player.avatar.group,
    remoteAvatar: (id) => game.remotes.avatarGroup(id),
    zone: () => s.zone, interior: spaceId, position: () => s.pos,
    colorOf: (id) => s.players.get(id)?.color,
    notify: (text) => toast(text),
    playClaps: (p, delays) => audioService(ctx)?.kit().engine.playBeatsAt('world.handclap', p.x, p.y + 1.3, p.z, delays) ?? null,
    onEightClap: (startMs) => game.bus.emit('social:eight-clap', { startMs }),
  });
  game.bus.on('net:social', ({ msg }) => {
    if (!SOCIAL_PRESETS_ENABLED && (msg.t === 'social:emote' || msg.t === 'social:ping')) return;
    social.handleServer(msg);
  });
  const dressed = new Map<string, THREE.Object3D>();   // remote avatars wearing an outfit (released when they go)
  game.bus.on('net:left', ({ id }) => { social.onPlayerLeft(id); const g = dressed.get(id); if (g) { removeAppearance(g); dressed.delete(id); } });
  game.bus.on('net:welcome', () => { social.reset(); social.announce(); });
  game.bus.on('net:status', ({ status }) => { if (status !== 'online') { for (const g of dressed.values()) removeAppearance(g); dressed.clear(); } });

  // ------------------------------------------------------------------ look (one wardrobe with the quests feature)
  const manager = () => questsService(ctx)?.manager;
  const isUnlocked = (id: string): boolean => manager()?.getState().rewards.includes(id) ?? false;
  const equippedAccessory = (): string | null => manager()?.getState().equipped.accessory ?? null;
  /** What the outfit layer draws and what is sent: reward hats are the quests feature's (PlayerState.cos). */
  const worn = (a: Appearance): Appearance => (isRewardPiece(a.hat) ? { ...a, hat: 'none' } : a);
  let look = loadAppearance(storage, isUnlocked);
  let syncing = false;
  /** Keep "quests accessory equipped" <=> "look.hat is that reward" (called from both sides). */
  const hatToQuests = (): void => {
    const m = manager();
    if (!m || syncing) return;
    syncing = true;
    try {
      const acc = equippedAccessory();
      if (isRewardPiece(look.hat)) { if (acc !== look.hat && !m.equip(look.hat)) look = { ...look, hat: 'none' }; }
      else if (acc) m.unequip('accessory');
    } finally { syncing = false; }
  };
  const questsToHat = (): void => {
    if (syncing) return;
    const acc = equippedAccessory();
    const hat = acc && isRewardPiece(acc) ? acc : isRewardPiece(look.hat) ? 'none' : look.hat;
    if (hat === look.hat) return;
    look = sanitizeAppearance({ ...look, hat }, isUnlocked);
    saveAppearance(look, storage);
    social.setAppearance(worn(look));
  };
  const setLook = (next: Appearance, opts: { announce?: boolean; save?: boolean } = {}): Appearance => {
    look = sanitizeAppearance(next, isUnlocked);
    hatToQuests();
    if (opts.save !== false) {
      saveAppearance(look, storage);
      try { storage?.setItem(LS_COLOR, look.body); } catch { /* private mode */ }
    }
    s.color = look.body;
    social.setAppearance(worn(look), opts.announce !== false);
    return look;
  };
  questsToHat();
  social.setAppearance(worn(look), false);
  let unsubQuests: (() => void) | null = null;
  const hookQuests = (): void => { if (!unsubQuests) { const m = manager(); if (m) { unsubQuests = m.subscribe(() => questsToHat()); questsToHat(); } } };
  hookQuests();
  // the colour picked on the start screen is the look's main colour (the editor writes it back for the next visit)
  const adoptStartColour = (color: string): void => {
    const hadSave = (() => { try { return !!storage?.getItem(APPEARANCE_STORAGE_KEY); } catch { return false; } })();
    if (color !== look.body) { look = sanitizeAppearance({ ...look, body: color }, isUnlocked); if (hadSave) saveAppearance(look, storage); }
    social.setAppearance(worn(look), false);
  };
  if (s.started) adoptStartColour(s.color); else game.bus.once('game:started', ({ color }) => adoptStartColour(color));

  let editor: AppearanceEditor | null = null;
  const openLook = (): void => {
    if (editor?.isOpen || !s.started) return;
    hookQuests(); questsToHat();
    panel.setOpen(false);
    if (photo.active) photo.exit();
    game.input.releaseLock();
    game.blockInput('look', true);
    editor = new AppearanceEditor({
      parent: document.body, initial: look, isUnlocked, storage,
      makeAvatar: (c) => new Avatar(c),
      onChange: (a) => { setLook(a, { announce: false, save: false }); },   // live on the real avatar; Cancel reverts through here
      onClose: (saved) => {
        game.blockInput('look', false);
        editor = null;
        if (saved) { setLook(saved); toast('Look saved'); }
        else setLook(look, { save: false });
      },
    });
  };

  // ------------------------------------------------------------------ seats
  let seats: Seat[] = [];
  let seatsFor: unknown = null;              // what the current list was built from (scene / POI layer)
  let seatFocus: Seat | null = null;
  let seated: Seat | null = null;
  let seatAbandoned = false;
  let camDistBefore: number | null = null;
  const SEAT_OWNER = 'social:seat';
  const exteriorSeats = (zone: ZoneId): Seat[] => {
    const layer = poisService(ctx)?.layer(zone);
    if (!layer) return [];
    // one synthetic POI per DRAWN prop instance: seats are exactly where the bench / table / chairs stand
    const fake: Poi[] = [], place = new Map<string, { yaw: number; x: number; z: number }>();
    const kinds: Array<[string, Poi['kind']]> = [['bench', 'bench'], ['picnic_table', 'picnic_table'], ['seating_set', 'outdoor_seating']];
    for (const chunk of layer.plan.chunks.values()) {
      for (const [prop, kind] of kinds) {
        const list = chunk.props.get(prop as never) as number[] | undefined;
        if (!list) continue;
        for (let i = 0; i + PROP_STRIDE <= list.length; i += PROP_STRIDE) {
          const x = list[i], z = list[i + 2], yaw = list[i + 3];
          const id = `${prop}/${Math.round(x * 10)}_${Math.round(z * 10)}`;
          if (place.has(id)) continue;
          place.set(id, { yaw, x, z });
          fake.push({ id, kind, zone, pos: [x, z] });
        }
      }
    }
    const world = ctx.world(zone);
    // + the benches and chairs of the stadium models (world/venues.ts: the manifests' seat rows)
    return [...seatsFromPois(fake, { zone, groundAt: (x, z) => world.terrainAt(x, z), placement: (poi) => place.get(poi.id) ?? null }), ...landmarkSeats(world.zone, (b) => world.buildingBaseY(b))];
  };
  const roomSeats = (scene: unknown): Seat[] => {
    const list = (scene as { layout?: { seats?: { x: number; y: number; z: number; rot: number }[] } }).layout?.seats;
    if (!Array.isArray(list)) return [];
    // chairs face -z at rot 0 and stand centred on (x, z): the sitter's feet go 0.3 m in front of the chair
    return list.map((c, i) => ({ id: `chair${i}`, pos: [c.x - Math.sin(c.rot) * 0.3, c.y, c.z - Math.cos(c.rot) * 0.3] as [number, number, number], facing: c.rot, kind: 'chair' as const, height: 0.44, label: 'seat' }));
  };
  const refreshSeats = (): void => {
    const scene = game.scenes.current;
    const source: unknown = scene instanceof ExteriorScene ? poisService(ctx)?.layer(s.zone) ?? scene : scene;
    if (source === seatsFor) return;
    seatsFor = source;
    seats = !scene ? [] : scene instanceof ExteriorScene ? exteriorSeats(s.zone) : scene.id.startsWith('room:') ? roomSeats(scene) : [];
    setSeatFocus(null);
  };
  const setSeatFocus = (seat: Seat | null): void => {
    if (seat === seatFocus) return;
    seatFocus = seat;
    game.interactions.removeByOwner(SEAT_OWNER);
    if (seat) game.interactions.add({ id: 'social:seat', kind: 'seat', x: seat.pos[0], z: seat.pos[2], radius: SEAT_REACH, prompt: seat.label ? `Sit: ${seat.label}` : 'Sit', owner: SEAT_OWNER, data: { seat } });
  };
  game.bus.on('interact', (ev) => {
    if (ev.target.owner !== SEAT_OWNER) return;
    ev.handled = true;
    if (ev.target.kind === 'seat:stand') social.stand();
    else social.sitOn((ev.target.data as { seat: Seat }).seat);
  });
  const pinToSeat = (seat: Seat): void => {
    const t = seatedTransform(seat), p = game.player;
    p.position.set(t.x, t.y, t.z); p.yaw = t.yaw;
    p.avatar.group.position.copy(p.position); p.avatar.group.rotation.y = t.yaw;
    s.pos[0] = t.x; s.pos[1] = t.y; s.pos[2] = t.z; s.yaw = t.yaw;
  };
  social.onSat = (seat) => {
    seated = seat; seatAbandoned = false;
    setSeatFocus(null);
    // E / the touch "Use" button stands up too (moving or jumping does as well)
    game.interactions.add({ id: 'social:stand', kind: 'seat:stand', x: seat.pos[0], z: seat.pos[2], radius: 1.2, prompt: 'Stand up', owner: SEAT_OWNER });
    game.player.canMove = false;
    pinToSeat(seat);
    if (game.player.camDist > 5.5) { camDistBefore = game.player.camDist; game.player.camDist = 4.2; }
  };
  const releaseSeat = (): void => {
    seated = null;
    game.interactions.removeByOwner(SEAT_OWNER); seatFocus = null;
    game.player.canMove = true;
    if (camDistBefore !== null) { game.player.camDist = camDistBefore; camDistBefore = null; }
  };
  social.onStood = (seat) => {
    const moved = seatAbandoned;
    releaseSeat();
    if (moved) return;                              // the player was taken elsewhere (map teleport, bus, door) meanwhile
    const p = standUpPosition(seat), scene = game.scenes.current;
    game.player.teleport(p[0], p[2], scene?.collider, p[1]);
  };
  const cancelTravelingClap = (): void => { if (social.emote.id === 'eight-clap') social.cancelEmote(); };
  game.bus.on('player:teleport', cancelTravelingClap);
  game.bus.on('scene:changed', () => {
    cancelTravelingClap();
    if (seated) { seatAbandoned = true; social.stand(); }
    refreshSeats();
  });

  // ------------------------------------------------------------------ wheels (emotes, quick chat)
  // Places of 'Meet at …' / 'Race you to …' travel as REFERENCES (shared/social.ts placeRef), never as text: the
  // sender names the nearest place by id, every receiver looks the name up in its own data (resolvePlace below).
  const places = (): NamedPlace[] => {
    const out: NamedPlace[] = [];
    const add = (ref: string | null, name: string, zone: ZoneId, x: number, z: number, landmark?: boolean): void => { if (ref && name) out.push(landmark ? { name, zone, x, z, ref, landmark } : { name, zone, x, z, ref }); };
    for (const l of landmarkList(ctx)) if (!l.indoor) add(placeRef('l', l.id), l.name, l.zone, l.pos[0], l.pos[1], true);
    for (const p of poisService(ctx)?.directory.entries ?? []) add(placeRef('p', p.id), p.name, p.zone, p.target.pos[0], p.target.pos[1]);
    const zone = game.currentZone();
    if (zone) for (const b of zone.buildings) if (b.name) add(placeRef('b', b.id), b.name, zone.id, b.centroid[0], b.centroid[1]);
    return out;
  };
  let placeCache: NamedPlace[] | null = null, placeCacheZone = '';
  const nearest = (): NamedPlace | null => {
    if (!placeCache || placeCacheZone !== s.zone) { placeCache = places(); placeCacheZone = s.zone; }
    return nearestLandmark(placeCache, s.zone, s.pos[0], s.pos[2]);
  };
  const nearestPlace = (): string | null => nearest()?.name ?? null;
  social.pings.resolvePlace = (ref, zone) => {
    const id = ref.slice(2);
    if (ref[0] === 'l') return landmarkList(ctx).find((l) => l.id === id && l.zone === zone && !l.indoor)?.name ?? null;
    if (ref[0] === 'p') { const e = poisService(ctx)?.directory.get(id); return e && e.zone === zone ? e.name : null; }
    return game.zoneData(zone)?.buildings.find((b) => b.id === id)?.name ?? null;
  };
  const quickChat = (id: QuickChatId): boolean => {
    if (!SOCIAL_PRESETS_ENABLED) return false;
    const arg = quickChatTakesArg(id) && !s.interior ? nearest()?.ref : undefined;
    const ok = social.quickChat(id, arg);
    if (!ok) toast('Slow down a little', 1400);
    return ok;
  };
  const playEmote = (id: EmoteId): boolean => {
    if (!SOCIAL_PRESETS_ENABLED) return false;
    if (seated) { toast('Stand up first', 1400); return false; }
    return social.playEmote(id);
  };
  const wheelRoot = document.body;
  const emoteWheel = new RadialWheel(wheelRoot, {
    title: 'Emotes', items: EMOTES.map((e) => ({ id: e.id, label: e.label, glyph: e.glyph })),
    onPick: (id) => { if (isEmoteId(id)) playEmote(id); },
  });
  const chatWheel = new RadialWheel(wheelRoot, {
    title: 'Quick chat', radius: 92, items: QUICK_CHATS.map((q) => ({ id: q.id, label: q.label, glyph: q.glyph })),
    onPick: (id) => { quickChat(id as QuickChatId); },
  });
  const wheelBlocked = (): boolean => !SOCIAL_PRESETS_ENABLED || !s.started || !!editor?.isOpen || !(game.input.enabled || photo?.active);
  bindWheelHoldKey(emoteWheel, { code: 'KeyT', isBlocked: () => wheelBlocked() || chatWheel.isOpen });
  bindWheelHoldKey(chatWheel, { code: 'KeyV', isBlocked: () => wheelBlocked() || emoteWheel.isOpen });
  // keyboard (wheel.ts handleKey): arrows aim, Enter or Space picks, Esc closes the wheel and must not open the Esc menu
  ctx.gameplay.menu.escapeGuards.push(() => {
    if (emoteWheel.isOpen || chatWheel.isOpen) { emoteWheel.close(false); chatWheel.close(false); return true; }
    return emoteWheel.escapedWithin() || chatWheel.escapedWithin();
  });

  // ------------------------------------------------------------------ pings
  const groundHere = (x: number, z: number): number => {
    const scene = game.scenes.current;
    return scene instanceof ExteriorScene ? ctx.world().groundAt(x, z, 'top') : game.player.groundY;
  };
  const dir = new THREE.Vector3();
  /** World ping where the camera looks (first ground hit within 90 m; else 20 m ahead of the player). */
  const pingAhead = (): boolean => {
    if (!SOCIAL_PRESETS_ENABLED) return false;
    game.camera.getWorldDirection(dir);
    const c = game.camera.position;
    let x = s.pos[0] - Math.sin(s.yaw) * 6, z = s.pos[2] - Math.cos(s.yaw) * 6;
    if (!s.interior) {
      x = s.pos[0] + dir.x * 20; z = s.pos[2] + dir.z * 20;
      for (let t = 3; t <= 90; t += 1.5) {
        const px = c.x + dir.x * t, py = c.y + dir.y * t, pz = c.z + dir.z * t;
        if (py <= groundHere(px, pz)) { x = px; z = pz; break; }
      }
    }
    return pingAt(x, z);
  };
  const pingAt = (x: number, z: number): boolean => {
    if (!SOCIAL_PRESETS_ENABLED) return false;
    const ok = social.pingAt([x, s.interior ? s.pos[1] : groundHere(x, z), z]);
    if (!ok) toast('Slow down a little', 1400);
    return ok;
  };

  // ------------------------------------------------------------------ bubbles + beacons
  const bubbles = new BubbleRenderer(game.ui.root, social.bubbles);
  bubbles.root.style.setProperty('pointer-events', 'none', 'important');   // #ui re-enables pointer events on its children: bubbles must never eat clicks / look drags
  const beacons = new PingMarkers();
  game.scenes.carry(beacons.group);
  const anchor = (id: string, out: THREE.Vector3): boolean => {
    const g = id === s.playerId || id === 'local' ? game.player.avatar.group : game.remotes.avatarGroup(id);
    if (!g || !g.visible || !g.parent) return false;
    out.copy(g.position); out.y += 2.55;
    return true;
  };

  // ------------------------------------------------------------------ photo mode
  const photo: PhotoMode = new PhotoMode({
    renderer: game.renderer, camera: game.camera, uiRoot: document.body,
    renderFrame: () => game.perf.render(0),       // the game's own pipeline (post chain included) leaves the frame on the canvas
    setHudVisible: (v) => game.ui.root.classList.toggle('hidden', !v),
    blockInput: (b) => game.blockInput('photo', b),
    setFrozen: (f) => { Avatar.frozen = f; },
    anchor: () => [s.pos[0], s.pos[1] + 1.5, s.pos[2]],
    groundAt: (x, z) => groundHere(x, z),
    ceilingAt: () => (game.scenes.current instanceof ExteriorScene ? Infinity : game.player.groundY + 3.4),
    placeName: () => s.indoorLabel ?? s.nearBuilding ?? (s.interior ? null : nearestPlace()) ?? ZONE_NAMES[s.zone] ?? null,
    now: () => game.net.serverNow(),
    onExit: () => { Avatar.frozen = false; },
  });
  const enterPhoto = (): boolean => {
    if (!s.started || photo.active || editor?.isOpen) return photo.active;
    panel.setOpen(false);
    game.input.releaseLock();
    photo.enter();
    return true;
  };

  // ------------------------------------------------------------------ friends: markers, meet-up, favourites
  const favourites = new Favourites(storage);
  const meet = new MeetUp();
  const world: WorldLookup = {
    buildingName: (zone, id) => campus.buildingById.get(id)?.name ?? game.zoneData(zone)?.buildings.find((b) => b.id === id)?.name ?? null,
    floorOf: (_zone, id, y) => (campus.buildingById.has(id) ? ENTRY_FLOOR + Math.round(y / FLOOR_H) : null),
    entranceOf: (zone, id) => {
      const b = campus.buildingById.get(id) ?? game.zoneData(zone)?.buildings.find((x) => x.id === id);
      const e = b?.entrances[0] ?? b?.centroid;
      return e ? { x: e[0], z: e[1] } : null;
    },
    zoneName: (zone) => ZONE_NAMES[zone] ?? String(zone),
  };
  const viewer = { zone: s.zone, interior: s.interior, pos: s.pos as readonly [number, number, number], playerId: s.playerId };
  let markers: FriendMarker[] = [];
  const refreshMarkers = (): void => {
    viewer.zone = s.zone; viewer.interior = s.interior; viewer.playerId = s.playerId;
    markers = friendMarkers(s.players.values(), viewer, favourites.has, world);
  };
  let meetWaypoint: unknown = null;                // the waypoint object WE set (somebody else's waypoint ends the meet-up)
  const setMeetWaypoint = (w: typeof s.waypoint): void => {
    s.waypoint = w; meetWaypoint = w;
    game.bus.emit('waypoint:changed', { waypoint: w });   // no "Waypoint set" toast every second
  };
  const meetUp = (id: string): boolean => {
    if (meet.targetId === id) { const u = meet.stop(); if (u.waypoint === null && s.waypoint === meetWaypoint) setMeetWaypoint(null); toast('Meet-up cancelled', 1600); return false; }
    const p = s.players.get(id);
    if (!p || id === s.playerId) return false;
    meet.start(p, Date.now());
    meetWaypoint = s.waypoint;                      // adopted until the first update replaces it
    toast(`Meeting up with ${meet.targetName}. Follow the waypoint.`, 2600);
    return true;
  };

  // map overlays: names next to the base's player dots, a ring at the door for players indoors, ping dots
  const drawLabel = (g: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, fav: boolean): void => {
    g.font = `700 ${px}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.lineWidth = Math.max(2, px * 0.28); g.strokeStyle = 'rgba(255,255,255,0.92)'; g.fillStyle = fav ? '#8a5a00' : '#0f1c2c';
    g.strokeText(text, x, y); g.fillText(text, x, y);
  };
  game.ui.minimap.overlays.push((g, project, dpr, radius) => {
    const now = game.net.serverNow();
    for (const m of social.pings.markers) {
      if (m.space !== null) continue;
      const [x, y] = project(m.p[0], m.p[2]);
      if (Math.hypot(x - radius, y - radius) > radius - 6 * dpr) continue;
      const ph = pingPhase(m, now);
      g.globalAlpha = ph.alpha; g.strokeStyle = m.color; g.lineWidth = 2 * dpr;
      g.beginPath(); g.arc(x, y, (3 + ph.pulse * 9) * dpr, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(x, y, 2.5 * dpr, 0, Math.PI * 2); g.fillStyle = m.color; g.fill();
      g.globalAlpha = 1;
    }
    for (const m of labelledMarkers(markers, 140, 4)) {
      const [x, y] = project(m.x, m.z);
      if (Math.hypot(x - radius, y - radius) > radius - 10 * dpr) continue;
      if (m.indoors) { g.beginPath(); g.arc(x, y, 4 * dpr, 0, Math.PI * 2); g.strokeStyle = m.color; g.lineWidth = 2 * dpr; g.stroke(); }
      if (m.id === meet.targetId) { g.beginPath(); g.arc(x, y, 7 * dpr, 0, Math.PI * 2); g.strokeStyle = '#ffd100'; g.lineWidth = 2 * dpr; g.stroke(); }
      drawLabel(g, m.label, x, y - 7 * dpr, 10 * dpr, m.favourite);
    }
  });
  game.ui.fullmap.layers.push((g, project, zoneId) => {
    const now = game.net.serverNow();
    if (zoneId === s.zone) for (const m of social.pings.markers) {
      if (m.space !== null) continue;
      const [x, y] = project(m.p[0], m.p[2]), ph = pingPhase(m, now);
      g.globalAlpha = ph.alpha; g.strokeStyle = m.color; g.lineWidth = 2.5;
      g.beginPath(); g.arc(x, y, 5 + ph.pulse * 12, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 1;
    }
    for (const m of markers) {
      if (m.zone !== zoneId) continue;
      const [x, y] = project(m.x, m.z);
      if (m.indoors) { g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fillStyle = 'rgba(255,255,255,0.85)'; g.fill(); g.strokeStyle = m.color; g.lineWidth = 3; g.stroke(); }
      if (m.id === meet.targetId) { g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.strokeStyle = '#ffd100'; g.lineWidth = 3; g.stroke(); }
      drawLabel(g, m.indoors ? `${m.label} (inside)` : m.label, x, y - 10, 12, m.favourite);
    }
  });

  // ------------------------------------------------------------------ panel, HUD buttons, menu entries, keys
  const panel = new SocialPanel({
    parent: document.body,
    onQuickChat: (id) => { quickChat(id); },
    onPing: () => { pingAt(s.pos[0], s.pos[2]); },
    onEmotes: () => emoteWheel.open(window.innerWidth / 2, window.innerHeight / 2, true),
    onLook: () => openLook(),
    onPhoto: () => { enterPhoto(); },
    onMeet: (id) => { meetUp(id); refreshMarkers(); panel.render(markers); },
    onToggleFavourite: (name) => { favourites.toggle(name); refreshMarkers(); panel.render(markers); },
    following: () => meet.targetId,
    onOpenChange: (open) => { if (open) { game.input.releaseLock(); refreshMarkers(); panel.render(markers); } },
    presets: SOCIAL_PRESETS_ENABLED,
  });
  // a menu entry: the menu closes on the click (ui/hudButtons.ts), then the wheel opens in tap mode at the screen centre
  const emoteBtn = h('button', { type: 'button', id: 'social-emote', title: 'Emotes (hold T)', onclick: () => { if (s.started && SOCIAL_PRESETS_ENABLED) emoteWheel.open(window.innerWidth / 2, window.innerHeight / 2, true); } }, 'Emote', h('span', { class: 'hud-wide' }, ' (T)'));
  const socialBtn = h('button', { type: 'button', id: 'social-toggle', title: SOCIAL_PRESETS_ENABLED ? 'Quick chat, people, look, photo mode' : 'People, look, photo mode', onclick: () => { if (s.started) panel.toggle(); } }, 'Social');
  // entries of the Esc menu's Activities (ui/hudButtons.ts); the HUD itself has no feature buttons
  for (const b of SOCIAL_PRESETS_ENABLED ? [emoteBtn, socialBtn] : [socialBtn]) addHudButton(b);
  const showUi = (): void => { emoteBtn.style.display = ''; socialBtn.style.display = ''; };
  if (s.started) showUi(); else { emoteBtn.style.display = 'none'; socialBtn.style.display = 'none'; game.bus.once('game:started', showUi); }

  // Esc menu: a "You & friends" section on the Game page
  const menu = ctx.gameplay.menu;
  const directEightClap = (): boolean => {
    if (!s.started || !game.input.enabled || panel.isOpen || emoteWheel.isOpen || chatWheel.isOpen) return false;
    return playEmote('eight-clap');
  };
  // also reachable from Menu > Game > Activities on every device (the HUD itself carries no feature buttons)
  if (SOCIAL_PRESETS_ENABLED) addHudButton(h('button', { type: 'button', id: 'activity-eight-clap', title: 'Perform the UCLA Eight Clap (8)', onclick: directEightClap }, keyHint('8-Clap', '8')));
  if (SOCIAL_PRESETS_ENABLED && game.ui.touch) {
    const button = h('button', { type: 'button', id: 'touch-eight-clap', class: 'touch-eight-clap',
      'aria-label': 'Perform the UCLA Eight Clap', 'aria-keyshortcuts': '8', onclick: directEightClap }, '8-Clap');
    button.addEventListener('keydown', e => { if (e.code === 'Space') e.stopPropagation(); });  // native button activation, without jumping
    game.ui.touch.el.append(button);
  }
  const page = menu.el.querySelector<HTMLElement>('.gp-menu-page');
  if (page) {
    const mbtn = (id: string, label: string, fn: () => void): HTMLButtonElement => h('button', { type: 'button', id, class: 'gp-btn', onclick: () => { menu.setOpen(false); fn(); } }, label);
    const section = h('div', { class: 'gp-menu-section', id: 'menu-social' }, h('h3', {}, 'You & friends'),
      h('div', { class: 'gp-menu-row' },
        mbtn('menu-look', 'Character look', openLook),
        mbtn('menu-photo', keyHint('Photo mode', 'P'), () => { enterPhoto(); }),
        mbtn('menu-people', SOCIAL_PRESETS_ENABLED ? 'People & quick chat' : 'People', () => panel.setOpen(true))));
    page.insertBefore(section, page.querySelector('#menu-status'));
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || !s.started) return;
    if (e.code === 'Digit8') {
      if (!e.defaultPrevented && !e.shiftKey && !e.isComposing && (e.target as HTMLElement | null)?.tagName !== 'SELECT' && directEightClap()) e.preventDefault();
    } else if (e.code === 'KeyP') {
      if (photo.active) { photo.exit(); e.preventDefault(); }
      else if (!s.room && game.input.enabled) { enterPhoto(); e.preventDefault(); }   // in a classroom P is the photo viewer
    } else if (e.code === 'KeyX' && game.input.enabled) pingAhead();
    else if (e.code === 'Escape' && panel.isOpen) panel.setOpen(false);
  });

  // ------------------------------------------------------------------ per frame (after player + remotes updated)
  const motion = { anim: 'idle' as string, speed: 0, wantsToMove: false };
  let slow = 1, fast = 0;
  game.addSystem((dt) => {
    const now = game.net.serverNow();
    game.input.lookFrozen = emoteWheel.isOpen || chatWheel.isOpen;
    let jumped = false;

    // seat: pinned while sitting (the controller would push the player out of the bench's collision box)
    if (seated && social.sit.phase !== 'standing') {
      const p = game.player.position;
      if (!seatAbandoned && Math.hypot(p.x - seated.pos[0], p.z - seated.pos[2]) > 3) { seatAbandoned = true; social.stand(); }
      else if (!seatAbandoned) pinToSeat(seated);
      jumped = game.input.consume('jump');           // a jump press (key or touch button) stands up instead of being saved for later
    } else if (seated && social.sit.phase === 'standing') releaseSeat();

    if (!Avatar.frozen) {
      const inp = game.input;
      motion.anim = s.anim; motion.speed = game.player.speed;
      motion.wantsToMove = Math.abs(inp.moveX) + Math.abs(inp.moveY) > 0.25 || inp.jumpHeld || jumped;
      social.update(dt, motion);
    }
    bubbles.update(now, game.camera, { width: window.innerWidth, height: window.innerHeight }, anchor);
    beacons.update(now, social.pings.markers);
    photo.update(dt);

    // 5 Hz: the seat in reach
    fast += dt;
    if (fast >= 0.2) {
      fast = 0;
      const free = s.started && !seated && social.sit.phase === 'standing' && !photo.active && seats.length > 0;
      setSeatFocus(free ? selectSeat(seats, { x: s.pos[0], y: s.pos[1], z: s.pos[2], occupied: social.seatTaken, yaw: s.yaw, reach: 1.9 }) : null);
    }

    // meet-up waypoint follows the player at 1 Hz (MeetUp throttles itself)
    if (meet.active) {
      if (s.waypoint !== meetWaypoint) meet.stop();   // the player (or a quest) set another waypoint: stop following
      else {
        viewer.zone = s.zone; viewer.interior = s.interior; viewer.playerId = s.playerId;
        const u = meet.update(Date.now(), s.players, viewer, world);
        if (u.waypoint !== undefined) setMeetWaypoint(u.waypoint);
        if (u.text) toast(u.text, 2600);
      }
    }

    // 1 Hz: seats of the space, friend markers, remote outfits bookkeeping
    slow += dt;
    if (slow < 1) return;
    slow = 0;
    hookQuests();
    refreshSeats();
    refreshMarkers();
    panel.render(markers);
    game.remotes.forEach((id, _st, avatar) => {
      const prev = dressed.get(id);
      if (prev && prev !== avatar) removeAppearance(prev);   // RemotePlayers rebuilt the avatar (name / colour change)
      if (outfitMeshCount(avatar) > 0) dressed.set(id, avatar); else if (prev) dressed.delete(id);
    });
  });
  refreshSeats();

  // ------------------------------------------------------------------ service
  const service: SocialService = { system: social, photo, favourites, openLook, openPanel: () => panel.setOpen(true),
    eightClap: directEightClap, look: () => ({ ...look }), seats: () => seats };
  ctx.services.set('social', service);

  // ------------------------------------------------------------------ test helpers (window.__game.social)
  const poseOf = (g: THREE.Object3D | null): Record<string, number> | null => {
    const rig = g ? findRig(g) : null;
    if (!rig) return null;
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    return { bodyY: r(rig.body.position.y), bodyRX: r(rig.body.rotation.x), armLX: r(rig.armL.root.rotation.x), armLZ: r(rig.armL.root.rotation.z), armRX: r(rig.armR.root.rotation.x), armRZ: r(rig.armR.root.rotation.z), legLX: r(rig.legL.root.rotation.x), kneeL: r(rig.legL.joint.rotation.x), headRY: r(rig.head.rotation.y) };
  };
  let lastPhoto: Blob | null = null;
  const blobToDataUrl = (b: Blob): Promise<string> => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); });
  ctx.testApi.social = {
    emoteIds: () => [...EMOTE_IDS],
    /** Start an emote on the local avatar (false: seated, rate limited or unknown id). */
    emote: (id: string) => (isEmoteId(id) ? playEmote(id) : false),
    cancelEmote: () => social.cancelEmote(),
    /** Test-only: hold every avatar's pose (what photo mode's "Freeze pose" does), e.g. for a screenshot mid-emote. */
    freeze: (on = true) => { Avatar.frozen = on; return Avatar.frozen; },
    /** Seats of the current space: [{ id, x, y, z, taken }]. */
    seats: () => { refreshSeats(); return seats.map((t) => ({ id: t.id, x: t.pos[0], y: t.pos[1], z: t.pos[2], kind: t.kind ?? 'bench', taken: social.seatTaken(t.id) })); },
    /** Sit on the nearest free seat in reach; with `anywhere` (default true) walk-teleport to the nearest free seat of the space first. Returns the seat id or null. */
    sit: (anywhere = true) => {
      refreshSeats();
      if (seated || social.sit.phase !== 'standing') return seated?.id ?? null;
      let seat = selectSeat(seats, { x: s.pos[0], y: s.pos[1], z: s.pos[2], occupied: social.seatTaken, yaw: s.yaw });
      if (!seat && anywhere) {
        let best = Infinity;
        for (const t of seats) { if (social.seatTaken(t.id)) continue; const d = Math.hypot(t.pos[0] - s.pos[0], t.pos[2] - s.pos[2]); if (d < best) { best = d; seat = t; } }
      }
      return seat && social.sitOn(seat) ? seat.id : null;
    },
    stand: () => { social.stand(); return social.sit.phase; },
    /** World ping at (x, z) of the current space (default: where the camera looks). */
    ping: (x?: number, z?: number) => (x === undefined || z === undefined ? pingAhead() : pingAt(x, z)),
    /** Quick chat by index into QUICK_CHATS or by id. */
    quickChat: (i: number | string) => { const q = typeof i === 'number' ? QUICK_CHATS[i] : QUICK_CHATS.find((c) => c.id === i); return q ? quickChat(q.id) : false; },
    setAppearance: (obj: Partial<Appearance>) => encodeAppearance(setLook({ ...look, ...obj } as Appearance)),
    randomAppearance: (seed?: number) => {
      let a = (seed ?? Math.floor(Math.random() * 1e9)) >>> 0;
      const rand = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      return encodeAppearance(setLook(randomAppearance(rand, isUnlocked)));
    },
    openLook: () => { openLook(); return !!editor?.isOpen; },
    closeLook: (save = false) => { editor?.close(save); return !editor; },
    openPanel: (open = true) => { panel.setOpen(open); return panel.isOpen; },
    openWheel: (which: 'emote' | 'chat' = 'emote', sticky = true) => { if (!SOCIAL_PRESETS_ENABLED) return false; (which === 'emote' ? emoteWheel : chatWheel).open(window.innerWidth / 2, window.innerHeight / 2, sticky); return true; },
    closeWheels: () => { emoteWheel.close(false); chatWheel.close(false); },
    photo: {
      enter: () => enterPhoto(),
      exit: () => { photo.exit(); return photo.active; },
      set: (key: string, value: unknown) => { photo.set(key as never, value as never); return { ...photo.settings }; },
      fov: (deg: number) => photo.setFov(deg), roll: (rad: number) => photo.setRoll(rad),
      /** Capture one frame: { size, type, width, height } (+ dataUrl when asked); null when the canvas cannot be read. */
      capture: async (withDataUrl = false) => {
        if (!photo.active) return null;
        const blob = await photo.capture();
        lastPhoto = blob;
        if (!blob) return null;
        return { size: blob.size, type: blob.type, width: game.renderer.domElement.width, height: game.renderer.domElement.height, ...(withDataUrl ? { dataUrl: await blobToDataUrl(blob) } : {}) };
      },
      last: () => (lastPhoto ? { size: lastPhoto.size, type: lastPhoto.type } : null),
    },
    /** Follow a player with the waypoint (toggle); false when unknown / stopped. */
    meetUp: (playerId: string) => meetUp(playerId),
    favourite: (name: string, on?: boolean) => { if (on === undefined) favourites.toggle(name); else if (on) favourites.add(name); else favourites.remove(name); refreshMarkers(); return favourites.list(); },
    state: () => {
      refreshMarkers();
      const remotes: Record<string, unknown> = {};
      game.remotes.forEach((id, st, avatar, visible) => {
        const a = social.remoteAppearance(id);
        remotes[id] = { name: st.name, visible, emote: social.remoteEmote(id), appearance: a ? encodeAppearance(a) : null, seat: social.occupancy.seatOf(id), outfitMeshes: outfitMeshCount(avatar), pose: poseOf(avatar) };
      });
      const now = game.net.serverNow();
      return {
        emote: social.emote.id, emoteLabel: social.currentEmoteLabel(), sit: social.sit.phase, seat: seated?.id ?? null, seatsHere: seats.length, seatFocus: seatFocus?.id ?? null,
        space: spaceId(), appearance: encodeAppearance(look), worn: encodeAppearance(worn(look)), look: { ...look }, outfitMeshes: outfitMeshCount(game.player.avatar.group), pose: poseOf(game.player.avatar.group),
        remotes,
        bubbles: social.bubbles.all().filter((b) => b.dieMs > now).map((b) => ({ owner: b.owner, kind: b.kind, text: b.text })), bubblesShown: bubbles.visibleCount,
        pings: social.pings.markers.map((m) => ({ from: m.from, name: m.name, text: m.text, p: m.p, space: m.space })),
        photo: { active: photo.active, settings: { ...photo.settings }, fov: photo.cam.fov, roll: photo.cam.roll, frozen: Avatar.frozen },
        meet: { targetId: meet.targetId, name: meet.targetName, waypoint: meet.active ? s.waypoint : null },
        favourites: favourites.list(),
        friends: markers.map((m) => ({ id: m.id, name: m.name, label: m.label, detail: m.detail, sameZone: m.sameZone, indoors: m.indoors, favourite: m.favourite, x: m.x, z: m.z })),
        ui: { panel: panel.isOpen, editor: !!editor?.isOpen, emoteWheel: emoteWheel.isOpen, chatWheel: chatWheel.isOpen },
      };
    },
  };
}
