// Phone-preset distance culling of small far-away props (the propCull feature drives it).
//
// Why: on the phone preset 140-250 draw calls per frame at busy spots are props that are a few pixels tall
// or already inside the fog (parked scooter hubs, NPC scooter riders, UCPD carts, Hill storefront signs,
// the black-market stall, quest boards, minigame posts). Each one still costs a draw call plus three.js
// per-object work every frame, and phone GPUs / drivers / CPUs choke on draw calls long before desktops do.
//
// What: a few times a second, every "unit" (a named top-level group of the exterior scene, or each of its
// direct children) whose bounding sphere is farther than its rule's distance from the camera is hidden.
// Hysteresis (hide past `distance + HYSTERESIS_M`, show again within `distance`) keeps a unit that sits on the
// edge from blinking, and nothing nearer than `distance` is ever hidden by this module.
//
// Ownership: several of these objects have their own `.visible` logic (NPC riders spawn / despawn, minigame
// posts step aside during an activity, ScooterModel hides itself at appear 0). So this module never writes
// the owner's flag. While a unit is tracked its `visible` property is replaced by an accessor: writes set the
// owner's value (kept even while culled), but reads return the DRAWN state, `own && !culled`, which three.js
// needs to skip the object. So code must not branch on, or toggle (`x.visible = !x.visible`), the `.visible`
// of these props: on phones a read can say false while the owner last wrote true. Keep the owner's state in
// the owner's own field instead (every owner today does). Releasing a unit (preset no longer phone, unit left
// the scene, interior entered) puts a plain property back with the owner's latest write.
//
// Bounding spheres are measured when a unit is first seen and again whenever its direct child count changes
// (a prop that adds its meshes later). A unit whose meshes change without the child count changing keeps its
// first sphere: a rule for such a prop must use 'children' units or a larger distance.
import * as THREE from 'three';

/** Which objects a rule culls: the named group itself, or each of its direct children separately. */
export type CullUnits = 'self' | 'children';

export interface PropCullRule {
  /** Name of a top-level object of the exterior scene (exact) or a prefix ending in ':' (e.g. 'minigame-post:'). */
  name: string;
  units: CullUnits;
  /** Hidden when the camera is farther than this from the unit's bounding sphere surface (m). */
  distance: number;
}

/**
 * The phone rules (investigate-draw/rules.out: the families with the most sub-4 px or beyond-fog draw calls).
 * Every distance is far beyond the prop's interaction radius (at most a few metres) and close to the phone
 * fog start (250 m), where these props are a few pixels tall. Buildings, landmark models, trees, ground,
 * players and anything indoors are never listed.
 */
export const PHONE_PROP_CULL_RULES: readonly PropCullRule[] = [
  { name: 'mount:scooters', units: 'children', distance: 150 },       // parked e-scooters (one child per scooter, or per hub once baked)
  { name: 'scooter-black-market', units: 'self', distance: 150 },     // the stall, its dealer and display scooters
  { name: 'npc-scooter-riders', units: 'children', distance: 200 },   // moving riders: one child per rider
  { name: 'ucpd-patrol-carts', units: 'children', distance: 200 },    // patrol carts: one child per cart
  { name: 'quest-board', units: 'self', distance: 200 },
  { name: 'minigame-post:', units: 'self', distance: 200 },
  { name: 'hill-venue-storefronts', units: 'children', distance: 250 }, // one child per storefront facade + sign
  { name: 'dining-signs', units: 'children', distance: 250 },
  { name: 'gym-storefront:', units: 'self', distance: 250 },
];

/** A unit hides past `distance + HYSTERESIS_M` and shows again within `distance`. */
export const HYSTERESIS_M = 15;
/** Seconds between distance passes (the props are tiny and far, so a quarter second of lag is invisible). */
export const CULL_INTERVAL_S = 0.25;
/** A camera jump larger than this (teleport, bus, respawn) runs a pass at once instead of waiting. */
export const CAMERA_JUMP_M = 25;

/** The hysteresis rule: show within `distance`, hide beyond `distance + hysteresis`, otherwise keep the state. */
export function nextCulled(culled: boolean, surfaceDistance: number, distance: number, hysteresis = HYSTERESIS_M): boolean {
  if (surfaceDistance <= distance) return false;
  if (surfaceDistance > distance + hysteresis) return true;
  return culled;
}

export function ruleFor(name: string, rules: readonly PropCullRule[]): PropCullRule | undefined {
  if (!name) return undefined;
  for (const r of rules) if (r.name.endsWith(':') ? name.startsWith(r.name) : name === r.name) return r;
  return undefined;
}

interface Unit {
  obj: THREE.Object3D;
  rule: PropCullRule;
  /** Bounding sphere centre in the unit's local frame (follows it when it moves) and radius (m), or null = no meshes. */
  centre: THREE.Vector3 | null;
  radius: number;
  /** The owner's visibility (what `visible` would be without us) and our verdict. */
  own: boolean;
  culled: boolean;
  /** Direct child count when the sphere was measured (a change triggers a re-measure). */
  kids: number;
}

export interface PropCullStats {
  enabled: boolean;
  /** Units currently tracked / currently hidden by distance. */
  units: number;
  culled: number;
  /** Distance passes run so far. */
  passes: number;
}

const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();

export class PropCuller {
  private readonly units = new Map<THREE.Object3D, Unit>();
  private readonly seen = new Set<THREE.Object3D>();
  private readonly lastCam = new THREE.Vector3(Number.NaN, 0, 0);
  private sinceLast = Number.POSITIVE_INFINITY;
  private passes = 0;
  private enabled = false;

  /** True while any unit is tracked (so a disabled caller still has to tick once to release them). */
  get active(): boolean { return this.units.size > 0; }

  constructor(private readonly rules: readonly PropCullRule[] = PHONE_PROP_CULL_RULES, private readonly interval = CULL_INTERVAL_S) {}

  /**
   * Per frame. `scene` is the exterior scene, or null indoors / without one (everything is released).
   * `enabled` is false on every preset but phone: then nothing is tracked and no object is touched.
   */
  tick(dt: number, scene: THREE.Object3D | null, camera: THREE.Vector3, enabled: boolean): void {
    if (!enabled || !scene) {
      if (this.units.size) this.releaseAll();
      this.enabled = enabled;
      this.sinceLast = Number.POSITIVE_INFINITY;
      return;
    }
    this.enabled = true;
    this.sinceLast += dt;
    const jumped = !(this.lastCam.distanceToSquared(camera) <= CAMERA_JUMP_M * CAMERA_JUMP_M); // NaN (first pass) counts as a jump
    if (this.sinceLast < this.interval && !jumped) return;
    this.sinceLast = 0;
    this.lastCam.copy(camera);
    this.pass(scene, camera);
  }

  /** Put every tracked unit back exactly as its owner last set it. */
  releaseAll(): void {
    for (const u of this.units.values()) release(u);
    this.units.clear();
  }

  stats(): PropCullStats {
    let culled = 0;
    for (const u of this.units.values()) if (u.culled) culled++;
    return { enabled: this.enabled, units: this.units.size, culled, passes: this.passes };
  }

  private pass(scene: THREE.Object3D, camera: THREE.Vector3): void {
    this.passes++;
    const seen = this.seen;
    seen.clear();
    for (const top of scene.children) {
      const rule = ruleFor(top.name, this.rules);
      if (!rule) continue;
      if (rule.units === 'self') this.visit(top, rule, camera, seen);
      else for (const c of top.children) this.visit(c, rule, camera, seen);
    }
    // units that left the scene (zone change, despawned prop, removed hub): release them and drop the reference
    if (seen.size !== this.units.size) {
      for (const [obj, u] of this.units) if (!seen.has(obj)) { release(u); this.units.delete(obj); }
    }
  }

  private visit(obj: THREE.Object3D, rule: PropCullRule, camera: THREE.Vector3, seen: Set<THREE.Object3D>): void {
    seen.add(obj);
    let u = this.units.get(obj);
    if (!u) { u = track(obj, rule); this.units.set(obj, u); }
    else if (obj.children.length !== u.kids) measure(u);
    if (!u.centre) return;
    _p.copy(u.centre).applyMatrix4(obj.matrixWorld);
    const surface = Math.max(0, _p.distanceTo(camera) - u.radius);
    u.culled = nextCulled(u.culled, surface, u.rule.distance);
  }
}

/** Bounding sphere of the unit in its local frame (null centre = no meshes yet). */
function measure(u: Unit): void {
  const obj = u.obj;
  u.kids = obj.children.length;
  obj.updateWorldMatrix(true, true);
  _box.makeEmpty().setFromObject(obj);
  if (_box.isEmpty()) { u.centre = null; u.radius = 0; return; }
  _box.getBoundingSphere(_sphere);
  _inv.copy(obj.matrixWorld).invert();
  u.centre = _sphere.center.clone().applyMatrix4(_inv);
  u.radius = _sphere.radius;
}

/** Start tracking: measure the unit and swap its `visible` for the composing accessor. */
function track(obj: THREE.Object3D, rule: PropCullRule): Unit {
  const u: Unit = { obj, rule, centre: null, radius: 0, own: obj.visible, culled: false, kids: 0 };
  measure(u);
  Object.defineProperty(obj, 'visible', {
    configurable: true,
    enumerable: true,
    get: () => u.own && !u.culled,
    set: (v: boolean) => { u.own = v; },
  });
  return u;
}

/** Stop tracking: a plain `visible` property again, holding the owner's latest value. */
function release(u: Unit): void {
  delete (u.obj as { visible?: boolean }).visible;
  u.obj.visible = u.own;
  u.culled = false;
}
