import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CULL_INTERVAL_S, HYSTERESIS_M, nextCulled, PHONE_PROP_CULL_RULES, PropCuller, ruleFor } from '../../src/perf/propCull.ts';

const box = (): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());

/** A scene with a parked-scooter group (children units) holding one scooter per x position, plus a stall (self unit). */
function world(xs: number[]) {
  const scene = new THREE.Scene();
  const scooters = new THREE.Group();
  scooters.name = 'mount:scooters';
  const kids = xs.map((x) => { const g = new THREE.Group(); g.add(box()); g.position.set(x, 0, 0); scooters.add(g); return g; });
  const stall = new THREE.Group();
  stall.name = 'scooter-black-market';
  stall.add(box());
  stall.position.set(0, 0, 400);
  const building = new THREE.Group();
  building.name = 'buildings';
  building.add(box());
  building.position.set(5000, 0, 0);
  scene.add(scooters, stall, building);
  scene.updateMatrixWorld(true);
  return { scene, scooters, kids, stall, building };
}

/** What the renderer would draw: every ancestor visible. */
const drawn = (o: THREE.Object3D): boolean => { for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };
const origin = new THREE.Vector3();

describe('nextCulled (hysteresis)', () => {
  it('shows within the distance, hides past distance + hysteresis, keeps its state in between', () => {
    expect(nextCulled(true, 150, 150)).toBe(false);
    expect(nextCulled(false, 150 + HYSTERESIS_M + 0.01, 150)).toBe(true);
    expect(nextCulled(false, 150 + HYSTERESIS_M / 2, 150)).toBe(false);
    expect(nextCulled(true, 150 + HYSTERESIS_M / 2, 150)).toBe(true);
  });
});

describe('ruleFor', () => {
  it('matches exact names and ":" prefixes only', () => {
    expect(ruleFor('mount:scooters', PHONE_PROP_CULL_RULES)?.units).toBe('children');
    expect(ruleFor('minigame-post:Swing Ghost Race', PHONE_PROP_CULL_RULES)?.units).toBe('self');
    expect(ruleFor('mount:scooters-extra', PHONE_PROP_CULL_RULES)).toBeUndefined();
    expect(ruleFor('buildings', PHONE_PROP_CULL_RULES)).toBeUndefined();
    expect(ruleFor('', PHONE_PROP_CULL_RULES)).toBeUndefined();
  });

  it('never culls closer than 150 m (all interaction radii are a few metres)', () => {
    for (const r of PHONE_PROP_CULL_RULES) expect(r.distance).toBeGreaterThanOrEqual(150);
  });
});

describe('PropCuller', () => {
  it('is a no-op when not enabled (laptop / desktop): no object is touched', () => {
    const w = world([10, 300]);
    const before = Object.getOwnPropertyDescriptor(w.kids[1]!, 'visible');
    const c = new PropCuller();
    for (let i = 0; i < 10; i++) c.tick(0.3, w.scene, origin, false);
    expect(c.stats()).toEqual({ enabled: false, units: 0, culled: 0, passes: 0 });
    expect(Object.getOwnPropertyDescriptor(w.kids[1]!, 'visible')).toEqual(before);
    expect(drawn(w.kids[1]!)).toBe(true);
  });

  it('hides far units of matching groups only, and shows them again when the camera comes near', () => {
    const w = world([10, 149, 300]);
    const c = new PropCuller();
    c.tick(0.016, w.scene, origin, true);
    expect(drawn(w.kids[0]!)).toBe(true);
    expect(drawn(w.kids[1]!)).toBe(true); // surface within 150 m
    expect(drawn(w.kids[2]!)).toBe(false);
    expect(drawn(w.stall)).toBe(false);
    expect(drawn(w.building)).toBe(true); // not a prop rule: never touched
    expect(Object.getOwnPropertyDescriptor(w.building, 'visible')?.get).toBeUndefined();
    expect(c.stats()).toMatchObject({ enabled: true, units: 4, culled: 2 });

    c.tick(0.016, w.scene, new THREE.Vector3(290, 0, 0), true); // camera jump: immediate pass
    expect(drawn(w.kids[2]!)).toBe(true);
    expect(drawn(w.kids[0]!)).toBe(false);
  });

  it('runs a pass every CULL_INTERVAL_S, or at once when the camera jumps', () => {
    const w = world([300]);
    const c = new PropCuller();
    c.tick(0.016, w.scene, origin, true);
    expect(c.stats().passes).toBe(1);
    const cam = new THREE.Vector3();
    let t = 0;
    while (t + 0.05 < CULL_INTERVAL_S) { cam.x += 1; c.tick(0.05, w.scene, cam, true); t += 0.05; }
    expect(c.stats().passes).toBe(1);
    c.tick(0.05, w.scene, cam, true);
    expect(c.stats().passes).toBe(2);
    c.tick(0.016, w.scene, new THREE.Vector3(0, 0, 100), true);
    expect(c.stats().passes).toBe(3);
  });

  it('follows moving units (NPC riders / carts move every frame)', () => {
    const w = world([10]);
    const c = new PropCuller();
    c.tick(0.016, w.scene, origin, true);
    expect(drawn(w.kids[0]!)).toBe(true);
    w.kids[0]!.position.x = 400;
    w.scene.updateMatrixWorld(true);
    c.tick(CULL_INTERVAL_S, w.scene, origin, true);
    expect(drawn(w.kids[0]!)).toBe(false);
  });

  it("never overrides the owner's own visibility (reads return the drawn state, writes keep the owner's value)", () => {
    const w = world([300, 300]);
    const [a, b] = w.kids as [THREE.Group, THREE.Group];
    const c = new PropCuller();
    c.tick(0.016, w.scene, origin, true);
    // owner hides a unit while we have it culled (an NPC rider despawns), then the camera comes near: stays hidden
    a.visible = false;
    c.tick(0.016, w.scene, new THREE.Vector3(300, 0, 0), true);
    expect(a.visible).toBe(false);
    expect(drawn(b)).toBe(true);
    // owner shows it again: drawn, because it is near now
    a.visible = true;
    expect(a.visible).toBe(true);
    // owner shows a unit while it is far: stays culled until near
    c.tick(0.016, w.scene, origin, true);
    b.visible = true;
    expect(b.visible).toBe(false);
  });

  it('releases everything with the owner value when disabled, indoors, or when a unit leaves the scene', () => {
    const w = world([300, 400]);
    const [a, b] = w.kids as [THREE.Group, THREE.Group];
    const c = new PropCuller();
    c.tick(0.016, w.scene, origin, true);
    expect(drawn(a)).toBe(false);
    a.visible = false; // owner change while culled survives the release

    // unit removed from its group: released at the next pass
    w.scooters.remove(b);
    c.tick(CULL_INTERVAL_S, w.scene, origin, true);
    expect(Object.getOwnPropertyDescriptor(b, 'visible')).toEqual({ value: true, writable: true, enumerable: true, configurable: true });
    expect(c.stats().units).toBe(2);

    // interior (no exterior scene): all released
    c.tick(0.016, null, origin, true);
    expect(c.stats().units).toBe(0);
    expect(Object.getOwnPropertyDescriptor(a, 'visible')).toEqual({ value: false, writable: true, enumerable: true, configurable: true });
    expect(drawn(w.stall)).toBe(true);

    // back outside, then the preset changes away from phone
    a.visible = true;
    c.tick(0.016, w.scene, origin, true);
    expect(drawn(a)).toBe(false);
    c.tick(0.016, w.scene, origin, false);
    expect(drawn(a)).toBe(true);
    expect(drawn(w.stall)).toBe(true);
    expect(c.stats()).toMatchObject({ enabled: false, units: 0, culled: 0 });
    expect(c.active).toBe(false);
  });

  it('re-measures a unit whose meshes are added after it was first seen', () => {
    const scene = new THREE.Scene();
    const post = new THREE.Group();
    post.name = 'minigame-post:Late';
    scene.add(post);
    scene.updateMatrixWorld(true);
    const c = new PropCuller();
    c.tick(0.016, scene, origin, true);
    expect(c.active).toBe(true);
    expect(drawn(post)).toBe(true); // no meshes yet: nothing to measure, never culled
    const m = box(); m.position.set(0, 0, 600);
    post.add(m);
    c.tick(CULL_INTERVAL_S, scene, origin, true);
    expect(drawn(m)).toBe(false); // the new mesh is measured and its unit culled
    c.tick(0.016, scene, new THREE.Vector3(0, 0, 590), true);
    expect(drawn(m)).toBe(true);
  });

  it('works on baked per-hub children too (a child that is a mesh, not a group)', () => {
    const scene = new THREE.Scene();
    const hubs = new THREE.Group();
    hubs.name = 'mount:scooters';
    const near = box(); near.position.set(50, 0, 0);
    const far = box(); far.position.set(0, 0, 500);
    hubs.add(near, far);
    scene.add(hubs);
    scene.updateMatrixWorld(true);
    const c = new PropCuller();
    c.tick(0.016, scene, origin, true);
    expect(drawn(near)).toBe(true);
    expect(drawn(far)).toBe(false);
  });
});
