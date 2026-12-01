import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { DEFAULT_APPEARANCE, SOCIAL_LIMITS, SocialRoom, encodeAppearance, parseC2SSocial, type C2SSocial, type S2CSocial } from '../../../shared/social.ts';
import { EIGHT_CLAP } from '../../src/social/emotes.ts';
import { outfitMeshCount, removeAppearance } from '../../src/social/outfit.ts';
import { createPose } from '../../src/social/pose.ts';
import { applyPose, createTestAvatarGroup, findRig } from '../../src/social/rig.ts';
import { SIT_DOWN_S, STAND_UP_S, seatNetId, type Seat } from '../../src/social/seats.ts';
import { SocialSystem, type SocialHost } from '../../src/social/system.ts';
import { wheelItemOffset, wheelPick, clampWheelCentre } from '../../src/social/wheel.ts';

type Client = {
  sys: SocialSystem; local: THREE.Group | null; remotes: Map<string, THREE.Group>; sent: C2SSocial[]; got: S2CSocial[]; toasts: string[];
  pos: [number, number, number]; interior: string | null;
  clapTracks: { delays: readonly number[]; stopped: boolean }[];
  clapStarts: number[];
};
const idle = { anim: 'idle', speed: 0, wantsToMove: false };
const rigFinite = (g: THREE.Object3D): boolean => {
  let ok = true;
  g.traverse((o) => { if (![o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z].every(Number.isFinite)) ok = false; });
  return ok;
};

/** Clients and the server reducer wired together in memory. */
function world() {
  const room = new SocialRoom();
  let now = 1_000_000;
  const clients = new Map<string, Client>();
  const deliver = (c: Client, m: S2CSocial) => { c.got.push(m); c.sys.handleServer(m); };
  const add = (id: string) => {
    const c: Client = { sys: null as unknown as SocialSystem, local: createTestAvatarGroup(), remotes: new Map(), sent: [], got: [], toasts: [], pos: [0, 0, 0], interior: null, clapTracks: [], clapStarts: [] };
    const host: SocialHost = {
      send: (m) => {
        c.sent.push(m);
        const parsed = parseC2SSocial(JSON.parse(JSON.stringify(m)));
        expect(parsed, JSON.stringify(m)).not.toBeNull();
        const out = room.handle(id, id.toUpperCase(), 'ucla', parsed!, now);
        for (const b of out.broadcast) for (const other of clients.values()) deliver(other, JSON.parse(JSON.stringify(b)) as S2CSocial);
        for (const r of out.reply) deliver(c, r);
      },
      serverNow: () => now, localId: () => id, localAvatar: () => c.local, remoteAvatar: (rid) => c.remotes.get(rid) ?? null,
      zone: () => 'ucla', interior: () => c.interior, position: () => c.pos, notify: (t) => c.toasts.push(t), colorOf: () => '#ff0000',
      playClaps: (_, delays) => {
        const track = { delays, stopped: false };
        c.clapTracks.push(track);
        return () => { track.stopped = true; };
      },
      onEightClap: (startMs) => c.clapStarts.push(startMs),
    };
    c.sys = new SocialSystem(host);
    for (const [oid, o] of clients) { o.remotes.set(id, createTestAvatarGroup()); c.remotes.set(oid, createTestAvatarGroup()); }
    clients.set(id, c);
    c.sys.handleServer(room.snapshotFor(id));
    return c;
  };
  const neutral = createPose();
  // stands in for Avatar.update(): the base animation rewrites its channels every frame before the social system runs
  const baseAnim = () => { for (const c of clients.values()) for (const g of [c.local, ...c.remotes.values()]) if (g) applyPose(findRig(g)!, neutral, 1); };
  const step = (ms: number, moving = false) => { now += ms; baseAnim(); for (const c of clients.values()) c.sys.update(ms / 1000, { anim: moving ? 'walk' : 'idle', speed: moving ? 2 : 0, wantsToMove: moving }); };
  const snapshot = () => (room.snapshotFor() as Extract<S2CSocial, { t: 'social:state' }>).players;
  return { add, step, room, snapshot, now: () => now };
}
const denied = (c: Client) => c.got.filter((f) => f.t === 'social:denied');

describe('SocialSystem end to end (clients + server reducer)', () => {
  it('plays an emote on the local avatar and the same pose on the remote copy', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    expect(a.sys.playEmote('eight-clap')).toBe(true);
    expect(b.sys.remoteEmote('a')).toBe('eight-clap');
    w.step(700);
    const mine = findRig(a.local!)!, theirs = findRig(b.remotes.get('a')!)!;
    expect(mine.armL.root.rotation.x).toBeGreaterThan(0.5);
    expect(theirs.armL.root.rotation.x).toBeCloseTo(mine.armL.root.rotation.x, 6);
    expect(theirs.armL.root.rotation.z).toBeCloseTo(mine.armL.root.rotation.z, 6);
    expect(a.sys.currentEmoteLabel()).toBe('8-Clap');
    w.step(EIGHT_CLAP.duration * 1000);
    expect(a.sys.emote.active).toBe(false);
    expect(b.sys.remoteEmote('a')).toBeNull();
    expect(theirs.head.rotation.y).toBeCloseTo(0, 9);
    expect(theirs.body.position.z).toBeCloseTo(0, 9);
  });
  it('movement cancels a looping emote for everyone', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    a.sys.playEmote('dance-bounce');
    w.step(1000);
    expect(b.sys.remoteEmote('a')).toBe('dance-bounce');
    w.step(16, true);
    expect(a.sys.emote.cancelling).toBe(true);
    expect(a.sent.at(-1)).toMatchObject({ t: 'social:emote', id: null });
    w.step(600);
    expect(a.sys.emote.active).toBe(false);
    expect(b.sys.remoteEmote('a')).toBeNull();
  });
  it('schedules the whole Eight Clap and joins a visible player mid-cheer at the current beat', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    b.remotes.get('a')!.visible = false;
    expect(a.sys.playEmote('eight-clap')).toBe(true);
    expect(a.sys.playEmote('eight-clap')).toBe(false);
    expect(a.clapStarts).toEqual([w.now()]);
    expect(b.clapStarts).toEqual([]);
    w.step(EIGHT_CLAP.first * 1000);
    w.step(10);
    expect(a.clapTracks).toHaveLength(1);
    expect(a.clapTracks[0].delays).toHaveLength(20);
    expect(a.clapTracks[0].delays[0]).toBe(0);
    expect(b.clapTracks).toHaveLength(0);
    b.remotes.get('a')!.visible = true;
    // The listener enters at the U call and joins in time for its three claps.
    w.step(Math.round((EIGHT_CLAP.cheerFrom - EIGHT_CLAP.first) * 1000) - 10);
    for (const c of [a, b]) expect(c.sys.bubbles.all().at(-1)).toMatchObject({ owner: 'a', text: 'U' });
    expect(b.clapTracks[0].delays).toHaveLength(12);
    expect(b.clapTracks[0].delays[0]).toBeCloseTo(0.56);
    for (let i = 0; i < 28; i++) w.step(280);
    expect(a.clapTracks).toHaveLength(1);
    expect(b.clapTracks).toHaveLength(1);
    expect(b.sys.bubbles.all().at(-1)?.text).toBe('Fight!');
    a.sys.playEmote('eight-clap');
    w.step(20);
    expect(a.clapTracks[1].delays).toHaveLength(20);
    w.step(240, true);
    w.step(1500);
    expect(a.clapTracks[1].stopped).toBe(true);
    expect(b.clapTracks[1].stopped).toBe(true);
  });
  it('playEmote refuses what the server would drop; taking a seat during the ground-sit loop cancels it for everyone', () => {
    const w = world(), a = w.add('a');
    expect(a.sys.playEmote('wave')).toBe(true);
    w.step(SOCIAL_LIMITS.emoteMinIntervalMs - 1);
    expect(a.sys.playEmote('bow')).toBe(false);
    expect(a.sys.emote.id).toBe('wave');
    w.step(200);
    expect(a.sys.playEmote('sit')).toBe(true);
    w.step(1000);
    expect(w.snapshot()[0].emote?.id).toBe('sit');
    expect(a.sys.sitOn({ id: 'bench:l', pos: [0.3, 0, 0], facing: 0 })).toBe(true);
    expect(w.snapshot()[0]).toMatchObject({ seat: 'ucla#-#bench:l' });
    expect(w.snapshot()[0].emote).toBeUndefined();
    expect(a.sys.playEmote('wave')).toBe(false);            // no emotes on a seat
    expect(denied(a)).toHaveLength(0);
  });
  it('rapid appearance changes are coalesced: nothing is denied and the last look is what the server ends up with', () => {
    const w = world(), a = w.add('a');
    const looks = ['#111111', '#222222', '#333333', '#444444'].map((body) => ({ ...DEFAULT_APPEARANCE, body }));
    for (const l of looks) { a.sys.setAppearance(l); w.step(16); }
    const sentLooks = () => a.sent.filter((m) => m.t === 'social:appearance');
    expect(sentLooks()).toHaveLength(1);
    for (let i = 0; i < 60; i++) w.step(16);
    expect(sentLooks()).toHaveLength(2);
    expect(denied(a)).toHaveLength(0);
    expect(w.snapshot()[0].a).toBe(encodeAppearance(looks[3]));
    a.sys.announce();                                       // announce() after a reconnect always goes out at once
    expect(sentLooks()).toHaveLength(3);
  });
  it('late joiners get appearance, seats and running dances from the snapshot', () => {
    const w = world(), a = w.add('a');
    const look = { ...DEFAULT_APPEARANCE, top: 'hoodie' as const, hat: 'cap' as const };
    a.sys.setAppearance(look);
    w.step(16);
    expect(outfitMeshCount(a.local!)).toBe(2);
    a.sys.playEmote('dance-shuffle');
    w.step(2000);
    const c = w.add('c');
    expect(c.sys.remoteAppearance('a')).toEqual(look);
    expect(c.sys.remoteEmote('a')).toBe('dance-shuffle');
    w.step(16);
    expect(outfitMeshCount(c.remotes.get('a')!)).toBe(2);
    // the avatar is re-created by the game (name change): the system dresses the new group
    c.remotes.set('a', createTestAvatarGroup());
    w.step(16);
    expect(outfitMeshCount(c.remotes.get('a')!)).toBe(2);
    expect(a.sent.filter((m) => m.t === 'social:appearance')).toEqual([{ t: 'social:appearance', a: encodeAppearance(look) }]);
    for (const g of [a.local!, ...c.remotes.values()]) removeAppearance(g);
  });
  it('seats: first come first served, the loser is stood up and told, standing frees the seat', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    const seats: Seat[] = [{ id: 'bench:l', pos: [0.5, 0, 0], facing: 0 }, { id: 'bench:r', pos: [1.4, 0, 0], facing: 0 }];
    const sat: string[] = [], stood: string[] = [];
    a.sys.onSat = (s) => sat.push(s.id); a.sys.onStood = (s) => stood.push(s.id);
    expect(a.sys.sitNearest(seats)?.id).toBe('bench:l');
    expect(sat).toEqual(['bench:l']);
    expect(w.room.seatOwner(seatNetId('ucla', null, 'bench:l'))).toBe('a');
    expect(b.sys.seatTaken('bench:l')).toBe(true);
    expect(a.sys.seatTaken('bench:l')).toBe(false);
    expect(b.sys.sitNearest(seats)?.id).toBe('bench:r');          // nearest FREE seat
    w.step(SIT_DOWN_S * 1000 + 20);
    expect(a.sys.sit.phase).toBe('seated');
    const remoteA = findRig(b.remotes.get('a')!)!;
    w.step(500);
    expect(remoteA.legL.root.rotation.x).toBeGreaterThan(1.2);     // remote copy shows the seated pose
    expect(findRig(a.local!)!.body.position.y).toBeLessThan(-0.3);
    // a race the server decides: b's client did not know yet
    b.sys.stand(); w.step(STAND_UP_S * 1000 + 20);
    b.sys.occupancy.clear();
    expect(b.sys.sitOn(seats[0])).toBe(true);
    expect(b.toasts).toEqual(['That seat is taken']);
    expect(b.sys.sit.phase).toBe('standing-up');
    // walking stands a up and frees the seat
    w.step(400, true); w.step(STAND_UP_S * 1000 + 20);
    expect(stood).toEqual(['bench:l']);
    expect(w.room.seatOwner(seatNetId('ucla', null, 'bench:l'))).toBeNull();
    w.step(1500);
    expect(remoteA.legL.root.rotation.x).toBeLessThan(0.05);
    expect(remoteA.body.position.z).toBeCloseTo(0, 6);
  });
  it('shows the earliest cheer in reach to each visitor, including a spectator entering mid-cheer', () => {
    const w = world(), a = w.add('a'), b = w.add('b'), spectator = w.add('spectator');
    const elapsed = (client: Client) => client.sys.nearbyEightClapTime({ x: 0, z: 0, radius: 1.7 });
    spectator.remotes.get('a')!.visible = spectator.remotes.get('b')!.visible = false;
    a.sys.playEmote('eight-clap');
    w.step(500);
    b.sys.playEmote('eight-clap');
    w.step(200);
    expect(elapsed(spectator)).toBeNull();
    spectator.remotes.get('a')!.visible = spectator.remotes.get('b')!.visible = true;
    expect([a, b, spectator].map(elapsed)).toEqual([0.7, 0.7, 0.7]);
    // A fan group in the plaza below the performers hears neither a local nor a visible remote cheer.
    const streetBelow = { x: 0, y: -5, z: 0, radius: 9 };
    expect([a, b, spectator].map(c => c.sys.nearbyEightClapTime(streetBelow))).toEqual([null, null, null]);

    a.pos[0] = 2;
    b.remotes.get('a')!.position.x = 2;
    spectator.remotes.get('a')!.position.x = 2;
    expect([a, b, spectator].map(elapsed)).toEqual([0.2, 0.2, 0.2]);
    spectator.remotes.get('b')!.visible = false;
    expect(elapsed(spectator)).toBeNull();
    b.sys.cancelEmote();
    expect([a, b].map(elapsed)).toEqual([null, null]);
  });
  it('quick-chats become bubbles for everyone and world markers in the same space', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    const pinged: string[] = [];
    b.sys.onPing = (m) => pinged.push(m.text);
    a.pos = [10, 2, 20];
    // the place travels as a reference; each client shows the name from its own data
    for (const c of [a, b]) c.sys.pings.resolvePlace = (ref) => (ref === 'l:bruin-bear' ? 'Bruin Bear' : null);
    expect(a.sys.quickChat('meet-at', 'l:bruin-bear')).toBe(true);
    expect(b.sys.bubbles.all().map((x) => [x.owner, x.text, x.kind])).toEqual([['a', 'Meet at Bruin Bear', 'quick']]);
    expect(a.sys.bubbles.count).toBe(1);                           // own bubble via the server echo
    expect(b.sys.pings.markers.map((m) => m.p)).toEqual([[10, 2, 20]]);
    expect(pinged).toEqual(['Meet at Bruin Bear']);
    a.sys.quickChat('gg'); a.sys.quickChat('go-bruins');
    expect(a.sys.quickChat('gg')).toBe(false);                     // rate limited locally, nothing sent
    expect(a.sent.filter((m) => m.t === 'social:ping')).toHaveLength(3);
    w.step(20_000);
    expect(b.sys.pings.markers).toHaveLength(0);
    b.sys.onPlayerLeft('a');
    expect(b.sys.bubbles.count).toBe(0);
    expect(b.sys.remoteEmote('a')).toBeNull();
    // a ping sent indoors carries the interior, is not shown outdoors and disappears for the sender once outside
    b.interior = 'way/42';
    expect(b.sys.quickChat('over-here')).toBe(true);
    expect(b.sent.at(-1)).toMatchObject({ t: 'social:ping', space: 'way/42' });
    expect(b.sys.pings.markers).toHaveLength(1);
    expect(a.sys.pings.markers).toHaveLength(0);
    b.interior = null; w.step(16);
    expect(b.sys.pings.markers).toHaveLength(0);
  });
  it('ignores garbage from the server; NaN / negative / huge frame times and vanished avatars never poison a rig', () => {
    const w = world(), a = w.add('a');
    w.add('b');
    a.sys.handleServer({ t: 'social:appearance', from: 'x', a: 'nonsense' });
    a.sys.handleServer({ t: 'social:emote', from: 'x', id: 'moonwalk' as never, ts: 0 });
    a.sys.handleServer({ t: 'social:state', players: [{ id: 'y', a: 'bad', emote: { id: 'nope' as never, ts: 1 } }] });
    expect(a.sys.remoteAppearance('x')).toBeNull();
    expect(a.sys.remoteEmote('x')).toBeNull();
    a.sys.handleServer({ t: 'social:emote', from: 'b', id: 'dance-bounce', ts: w.now() });
    a.sys.handleServer({ t: 'social:sit', from: 'b', seat: 'ucla#-#x' });
    a.sys.playEmote('dance-shuffle');
    for (const dt of [NaN, -1, 0, 1e9, Infinity, 0.016]) a.sys.update(dt, idle);
    expect(rigFinite(a.local!)).toBe(true); expect(rigFinite(a.remotes.get('b')!)).toBe(true);
    a.local = null; a.remotes.clear();
    w.step(16); a.sys.onPlayerLeft('b'); a.sys.onPlayerLeft('nobody'); a.sys.reset(); w.step(16);
    expect(a.sys.bubbles.count).toBe(0);
  });
  it('reset() gives back the joint channels of remote avatars that keep existing', () => {
    const w = world(), a = w.add('a');
    const remote = createTestAvatarGroup(); a.remotes.set('b', remote);
    a.sys.handleServer({ t: 'social:emote', from: 'b', id: 'dance-shuffle', ts: w.now() - 2000 });
    w.step(500);
    const rig = findRig(remote)!;
    expect(Math.abs(rig.body.rotation.y) + Math.abs(rig.legL.root.rotation.z)).toBeGreaterThan(0.01);
    a.sys.reset();
    for (const v of [rig.body.rotation.y, rig.body.position.z, rig.legL.root.rotation.z, rig.head.rotation.y]) expect(Math.abs(v)).toBe(0);
  });
});

describe('wheel selection maths', () => {
  it('maps pointer offsets to segments clockwise from the top with a dead zone, and keeps the wheel on screen', () => {
    for (const [x, y, n, i] of [[0, 0, 8, -1], [5, -5, 8, -1], [0, -100, 8, 0], [100, 0, 8, 2], [0, 100, 8, 4], [-100, 0, 8, 6], [-10, -100, 8, 0], [-70, -70, 8, 7],
      [50, 50, 0, -1], [NaN, NaN, 8, -1], [0, 100, 1, 0]]) expect(wheelPick(x, y, n), `${x},${y},${n}`).toBe(i);
    for (let n = 3; n <= 12; n++) for (let i = 0; i < n; i++) { const o = wheelItemOffset(i, n, 100); expect(wheelPick(o.x, o.y, n)).toBe(i); }
    expect(clampWheelCentre(5, 5, 150, 800, 600)).toEqual({ x: 150, y: 150 });
    expect(clampWheelCentre(790, 590, 150, 800, 600)).toEqual({ x: 650, y: 450 });
    expect(clampWheelCentre(400, 300, 150, 800, 600)).toEqual({ x: 400, y: 300 });
  });
});
