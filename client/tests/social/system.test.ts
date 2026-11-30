import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { DEFAULT_APPEARANCE, SocialRoom, encodeAppearance, parseC2SSocial, type C2SSocial, type S2CSocial } from '../../../shared/social.ts';
import { EIGHT_CLAP } from '../../src/social/emotes.ts';
import { outfitMeshCount, removeAppearance } from '../../src/social/outfit.ts';
import { createPose } from '../../src/social/pose.ts';
import { applyPose, createTestAvatarGroup, findRig } from '../../src/social/rig.ts';
import { SIT_DOWN_S, STAND_UP_S, seatNetId, type Seat } from '../../src/social/seats.ts';
import { SocialSystem, type SocialHost } from '../../src/social/system.ts';
import { wheelItemOffset, wheelPick, clampWheelCentre } from '../../src/social/wheel.ts';

/** Two clients and the server reducer wired together in memory. */
function world() {
  const room = new SocialRoom();
  let now = 1_000_000;
  const clients = new Map<string, { sys: SocialSystem; local: THREE.Group; remotes: Map<string, THREE.Group>; sent: C2SSocial[]; toasts: string[]; pos: [number, number, number] }>();
  const add = (id: string) => {
    const c = { sys: null as unknown as SocialSystem, local: createTestAvatarGroup(), remotes: new Map<string, THREE.Group>(), sent: [] as C2SSocial[], toasts: [] as string[], pos: [0, 0, 0] as [number, number, number] };
    const host: SocialHost = {
      send: (m) => {
        c.sent.push(m);
        const parsed = parseC2SSocial(JSON.parse(JSON.stringify(m)));
        expect(parsed, JSON.stringify(m)).not.toBeNull();
        const out = room.handle(id, id.toUpperCase(), 'ucla', parsed!, now);
        for (const b of out.broadcast) for (const other of clients.values()) other.sys.handleServer(JSON.parse(JSON.stringify(b)) as S2CSocial);
        for (const r of out.reply) c.sys.handleServer(r);
      },
      serverNow: () => now, localId: () => id, localAvatar: () => c.local, remoteAvatar: (rid) => c.remotes.get(rid) ?? null,
      zone: () => 'ucla', interior: () => null, position: () => c.pos, notify: (t) => c.toasts.push(t), colorOf: () => '#ff0000',
    };
    c.sys = new SocialSystem(host);
    for (const [oid, o] of clients) { o.remotes.set(id, createTestAvatarGroup()); c.remotes.set(oid, createTestAvatarGroup()); }
    clients.set(id, c);
    c.sys.handleServer(room.snapshotFor(id));
    return c;
  };
  const neutral = createPose();
  // stands in for Avatar.update(): the base animation rewrites its channels every frame before the social system runs
  const baseAnim = () => { for (const c of clients.values()) for (const g of [c.local, ...c.remotes.values()]) applyPose(findRig(g)!, neutral, 1); };
  const step = (ms: number, moving = false) => { now += ms; baseAnim(); for (const c of clients.values()) c.sys.update(ms / 1000, { anim: moving ? 'walk' : 'idle', speed: moving ? 2 : 0, wantsToMove: moving }); };
  return { add, step, room, now: () => now };
}

describe('SocialSystem end to end (two clients + server reducer)', () => {
  it('plays an emote on the local avatar and the same pose on the remote copy', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    expect(a.sys.playEmote('eight-clap')).toBe(true);
    expect(b.sys.remoteEmote('a')).toBe('eight-clap');
    w.step(700);
    const mine = findRig(a.local)!, theirs = findRig(b.remotes.get('a')!)!;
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
  it('late joiners get appearance, seats and running dances from the snapshot', () => {
    const w = world(), a = w.add('a');
    const look = { ...DEFAULT_APPEARANCE, top: 'hoodie' as const, hat: 'cap' as const };
    a.sys.setAppearance(look);
    w.step(16);
    expect(outfitMeshCount(a.local)).toBe(2);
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
    for (const g of [a.local, ...c.remotes.values()]) removeAppearance(g);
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
    expect(a.sys.playEmote('wave')).toBe(false);                   // no emotes while seated
    const remoteA = findRig(b.remotes.get('a')!)!;
    w.step(500);
    expect(remoteA.legL.root.rotation.x).toBeGreaterThan(1.2);     // remote copy shows the seated pose
    expect(findRig(a.local)!.body.position.y).toBeLessThan(-0.3);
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
  it('quick-chats become bubbles for everyone and world markers in the zone; chat lines become bubbles', () => {
    const w = world(), a = w.add('a'), b = w.add('b');
    const pinged: string[] = [];
    b.sys.onPing = (m) => pinged.push(m.text);
    a.pos = [10, 2, 20];
    expect(a.sys.quickChat('meet-at', 'Bruin Bear')).toBe(true);
    expect(b.sys.bubbles.all().map((x) => [x.owner, x.text, x.kind])).toEqual([['a', 'Meet at Bruin Bear', 'quick']]);
    expect(a.sys.bubbles.count).toBe(1);                           // own bubble via the server echo
    expect(b.sys.pings.markers.map((m) => m.p)).toEqual([[10, 2, 20]]);
    expect(pinged).toEqual(['Meet at Bruin Bear']);
    a.sys.quickChat('gg'); a.sys.quickChat('go-bruins');
    expect(a.sys.quickChat('gg')).toBe(false);                     // rate limited locally, nothing sent
    expect(a.sent.filter((m) => m.t === 'social:ping')).toHaveLength(3);
    b.sys.onChat('a', 'hello <b>there</b>');
    expect(b.sys.bubbles.all().at(-1)).toMatchObject({ kind: 'chat', text: 'hello bthere/b' });
    w.step(20_000);
    expect(b.sys.pings.markers).toHaveLength(0);
    b.sys.onPlayerLeft('a');
    expect(b.sys.bubbles.count).toBe(0);
    expect(b.sys.remoteEmote('a')).toBeNull();
  });
  it('ignores garbage from the server without throwing', () => {
    const w = world(), a = w.add('a');
    a.sys.handleServer({ t: 'social:appearance', from: 'x', a: 'nonsense' });
    a.sys.handleServer({ t: 'social:emote', from: 'x', id: 'moonwalk' as never, ts: 0 });
    a.sys.handleServer({ t: 'social:state', players: [{ id: 'y', a: 'bad', emote: { id: 'nope' as never, ts: 1 } }] });
    expect(a.sys.remoteAppearance('x')).toBeNull();
    expect(a.sys.remoteEmote('x')).toBeNull();
    w.step(16);
    a.sys.reset();
    expect(a.sys.bubbles.count).toBe(0);
  });
});

describe('wheel selection maths', () => {
  it('maps pointer offsets to segments clockwise from the top with a dead zone', () => {
    expect(wheelPick(0, 0, 8)).toBe(-1);
    expect(wheelPick(5, -5, 8)).toBe(-1);
    expect(wheelPick(0, -100, 8)).toBe(0);
    expect(wheelPick(100, 0, 8)).toBe(2);
    expect(wheelPick(0, 100, 8)).toBe(4);
    expect(wheelPick(-100, 0, 8)).toBe(6);
    expect(wheelPick(-10, -100, 8)).toBe(0);                       // wraps around the top
    expect(wheelPick(-70, -70, 8)).toBe(7);
    expect(wheelPick(50, 50, 0)).toBe(-1);
    for (let n = 3; n <= 12; n++) for (let i = 0; i < n; i++) { const o = wheelItemOffset(i, n, 100); expect(wheelPick(o.x, o.y, n)).toBe(i); }
  });
  it('keeps the wheel on screen', () => {
    expect(clampWheelCentre(5, 5, 150, 800, 600)).toEqual({ x: 150, y: 150 });
    expect(clampWheelCentre(790, 590, 150, 800, 600)).toEqual({ x: 650, y: 450 });
    expect(clampWheelCentre(400, 300, 150, 800, 600)).toEqual({ x: 400, y: 300 });
  });
});
