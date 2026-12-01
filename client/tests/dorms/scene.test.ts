import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DormInteriorScene, FIXTURE_DORMS, generateDormBuilding, plaqueText, setDormDaylight } from '../../src/dorms/index.ts';
import type { DormInteractable, DormLayout, DormSceneDeps } from '../../src/dorms/index.ts';

function rig(layout: DormLayout, extra: Partial<DormSceneDeps> = {}) {
  const items = new Map<string, DormInteractable>();
  const log = { toasts: [] as string[], placed: [] as { x: number; z: number; yaw: number; moved: boolean }[], exits: 0, floors: [] as number[], plaques: 0 };
  const scene = new DormInteriorScene(layout, {
    quality: 'phone',
    interactions: { add: (it) => { items.set(it.id, it); }, removeByOwner: (o) => { for (const [k, v] of items) if (v.owner === o) items.delete(k); } },
    emit: (_t, p) => { log.toasts.push(p.text); },
    placePlayer: (x, z, yaw, col) => { const p = { x, z }; const moved = col.resolveCircle(p, 0.4, 0); log.placed.push({ x, z, yaw, moved }); },
    onExit: () => { log.exits++; },
    onFloorChanged: (i) => { log.floors.push(i); },
    ...extra,
  });
  return { scene, items, log };
}

const classic = generateDormBuilding(FIXTURE_DORMS[0]);

describe('DormInteriorScene', () => {
  it('implements the GameScene surface and starts on the ground floor', () => {
    const { scene, items, log } = rig(classic);
    expect(scene.id).toBe('dorm:fixture-classic');
    expect(scene.scene).toBeInstanceOf(THREE.Scene);
    expect(scene.floorIndex).toBe(0);
    expect(scene.bounds.maxX).toBeLessThan(classic.width);
    expect(scene.groundAt(1, 1)).toBe(0);
    expect(log.floors).toEqual([0]);
    expect(items.size).toBe(0);                       // nothing registered before enter()
    scene.enter('exterior:ucla');
    expect([...items.values()].map((i) => i.kind).sort()).toEqual(['dorm:elevator', 'dorm:exit', 'dorm:plaque', 'dorm:stairs', 'dorm:stairs', ...(classic.floors[0].rooms.some((r) => r.kind === 'dining') ? ['dorm:venue'] : [])].sort());
    expect([...items.values()].every((i) => i.owner === scene.id)).toBe(true);
    scene.exit('exterior:ucla');
    expect(items.size).toBe(0);
    scene.dispose();
  });

  it('entrance is a free spot inside the collider', () => {
    const { scene } = rig(classic);
    const p = { x: scene.entrance.x, z: scene.entrance.z };
    expect(scene.collider.resolveCircle(p, 0.4, 0)).toBe(false);
    expect(scene.roomAt(p.x, p.z)?.kind).toBe('lobby');
    scene.dispose();
  });

  it('stairs change floor, re-register interactables and place the player at the same stairwell', () => {
    const { scene, items, log } = rig(classic);
    scene.enter(null);
    const collider = scene.collider;
    const up = [...items.values()].find((i) => i.data.type === 'stairs' && i.data.connectorId === 'stairs-e')!;
    expect(scene.handleInteract(up)).toBe(true);
    expect(scene.floorIndex).toBe(1);
    expect(scene.collider).toBe(collider);            // stable object for the engine
    expect(log.floors).toEqual([0, 1]);
    const c = classic.floors[1].connectors.find((k) => k.id === 'stairs-e')!;
    expect(log.placed.at(-1)).toMatchObject({ x: c.x, z: c.z, moved: false });
    expect(log.toasts.at(-1)).toMatch(/floor 2/);
    const kinds = [...items.values()].map((i) => i.id);
    expect(kinds.some((id) => id.includes(':exit'))).toBe(false);
    expect(kinds.filter((id) => id.endsWith(':down'))).toHaveLength(2);
    expect(scene.scene.children.filter((o) => o.name.startsWith('dorm:'))).toHaveLength(1);   // old floor removed
    const down = [...items.values()].find((i) => i.id.endsWith('stairs-w:down'))!;
    scene.handleInteract(down);
    expect(scene.floorIndex).toBe(0);
    scene.dispose();
  });

  it('elevator: default goes up and wraps; with a picker it goes where asked', async () => {
    const a = rig(classic);
    a.scene.enter(null);
    const n = classic.floors.length;
    for (let i = 1; i <= n; i++) {
      const el = [...a.items.values()].find((it) => it.kind === 'dorm:elevator')!;
      a.scene.handleInteract(el);
      expect(a.scene.floorIndex).toBe(i % n);
    }
    a.scene.dispose();
    let asked: number[] = [];
    const b = rig(classic, { pickFloor: (cur, floors) => { asked = [cur, floors.length]; return Promise.resolve(3); } });
    b.scene.enter(null);
    b.scene.handleInteract([...b.items.values()].find((it) => it.kind === 'dorm:elevator')!);
    await Promise.resolve(); await Promise.resolve();
    expect(asked).toEqual([0, n]);
    expect(b.scene.floorIndex).toBe(3);
    const c = classic.floors[3].connectors.find((k) => k.id === 'elevator')!;
    expect(b.log.placed.at(-1)).toMatchObject({ x: c.x, z: c.z, moved: false });
    b.scene.dispose();
  });

  it('exit and plaque are routed; foreign targets are ignored', () => {
    const { scene, items, log } = rig(classic);
    scene.enter(null);
    expect(scene.handleInteract({ kind: 'entrance', owner: 'exterior:ucla' })).toBe(false);
    expect(scene.handleInteract({ kind: 'dorm:exit', owner: 'dorm:other', data: { type: 'exit', dormId: 'x' } })).toBe(false);
    scene.handleInteract([...items.values()].find((i) => i.kind === 'dorm:exit')!);
    expect(log.exits).toBe(1);
    scene.handleInteract([...items.values()].find((i) => i.kind === 'dorm:plaque')!);
    expect(log.toasts.at(-1)).toBe(plaqueText(classic.plaque));
    expect(log.toasts.at(-1)).toMatch(/Fixture Classic Hall · Classic Residence Hall · 4 floors · opened 1959 · 800 residents · dining: Fixture Dining Commons/);
    scene.dispose();
  });

  it('teleport sweep: every room of every fixture dorm can be visited and the spot is free', () => {
    for (const dorm of FIXTURE_DORMS) {
      const layout = generateDormBuilding(dorm);
      const { scene, log } = rig(layout);
      const targets = scene.teleportTargets();
      expect(targets.length).toBe(layout.floors.reduce((s, f) => s + f.rooms.length, 0));
      for (const t of targets) {
        const got = scene.teleportToRoom(t.roomId);
        expect(got).toEqual(t);
        expect(scene.floorIndex).toBe(t.floor);
        const last = log.placed.at(-1)!;
        expect(last, `${dorm.id} ${t.roomId}`).toMatchObject({ x: t.x, z: t.z, moved: false });
        expect(scene.roomAt(t.x, t.z)?.id).toBe(t.roomId);
      }
      expect(scene.teleportToRoom('nope')).toBeNull();
      expect(scene.setFloor(99)).toBe(false);
      scene.dispose();
    }
  });

  it('update() hides the ceiling only when the camera is above it', () => {
    const { scene } = rig(classic);
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(5, 1.6, 5); scene.update(0.016, cam, 5, 5);
    expect(scene.current!.ceiling.visible).toBe(true);
    cam.position.y = 8; scene.update(0.016, cam, 5, 5);
    expect(scene.current!.ceiling.visible).toBe(false);
    scene.dispose();
    expect(scene.current).toBeNull();
  });

  it('follows the time of day: deps.daylight (polled in update) or setDormDaylight; light count never changes', () => {
    const cam = new THREE.PerspectiveCamera();
    let k = 1;
    const a = rig(classic, { daylight: () => k });
    const lights = (sc: DormInteriorScene): THREE.Light[] => sc.current!.lights;
    const n = lights(a.scene).length, dayHemi = lights(a.scene)[0].intensity;
    k = 0; a.scene.update(0.016, cam, 0, 0);
    expect(lights(a.scene)[0].intensity).toBeLessThan(dayHemi);
    expect(lights(a.scene).length).toBe(n);
    expect(a.scene.daylight).toBe(0);
    a.scene.setFloor(1, null, false);                       // a new floor starts at the current time of day
    expect(lights(a.scene)[0].intensity).toBeLessThan(dayHemi);
    a.scene.dispose();
    const b = rig(classic);
    const day = lights(b.scene)[0].intensity;
    setDormDaylight(0);
    expect(lights(b.scene)[0].intensity).toBeLessThan(day);
    setDormDaylight(NaN);                                   // garbage = back to the default (full day)
    expect(lights(b.scene)[0].intensity).toBeCloseTo(day, 6);
    setDormDaylight(1);
    b.scene.dispose();
  });
});
