// Scooter Black Market (near Centennial Hall, Southern Regional Library Facility, and the Hill tennis courts),
// Banana Man costume + throwable bananas, and Royce-Powell Quad student swiping economy.
import * as THREE from 'three';
import { ScooterModel } from './vehicleModels.ts';

/** Open alley between Southern Regional Library Facility (z=-55), Hill tennis courts (z=-101), and Centennial/Olympic Hall. */
export const BLACK_MARKET_POS: readonly [number, number] = [-934, -84];
export const BLACK_MARKET_YAW = Math.PI * 0.44;

/** Royce Hall / Powell Library Quad (Dickson Court) bounds for student swiping. */
export const QUAD_BOUNDS = {
  minX: 110,
  maxX: 225,
  minZ: -220,
  maxZ: -60,
} as const;

export function isInQuad(x: number, z: number): boolean {
  return x >= QUAD_BOUNDS.minX && x <= QUAD_BOUNDS.maxX && z >= QUAD_BOUNDS.minZ && z <= QUAD_BOUNDS.maxZ;
}

export type BlackMarketItemId = 'hyper-ecu' | 'stealth-scooter' | 'banana-gold' | 'quad-gloves';

export interface BlackMarketItem {
  id: BlackMarketItemId;
  name: string;
  price: number;
  summary: string;
}

export const BLACK_MARKET_ITEMS: readonly BlackMarketItem[] = [
  {
    id: 'hyper-ecu',
    name: 'Overclocked 40 m/s ECU',
    price: 75,
    summary: 'Permanently unlocks 40 m/s HYPER mode on every e-scooter.',
  },
  {
    id: 'banana-gold',
    name: 'Golden Banana Suit',
    price: 90,
    summary: 'Doubles banana sale payouts ($30 per banana) with golden peel shine.',
  },
  {
    id: 'quad-gloves',
    name: 'Sleight-of-Hand Gloves',
    price: 110,
    summary: 'Boosts Quad student swipes to $40-$65 and cuts cooldown in half.',
  },
  {
    id: 'stealth-scooter',
    name: 'Midnight Black-Market Scooter',
    price: 120,
    summary: 'Unlocks 40 m/s HYPER mode and lets you roll out on a tuned scooter anytime.',
  },
];

export interface BlackMarketState {
  bucks: number;
  owned: BlackMarketItemId[];
  bananaSales: number;
  quadSwipes: number;
}

const STORAGE_KEY = 'ucw.blackMarket';

export function defaultBlackMarketState(): BlackMarketState {
  return { bucks: 0, owned: [], bananaSales: 0, quadSwipes: 0 };
}

export function loadBlackMarket(): BlackMarketState {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return defaultBlackMarketState();
    const p = JSON.parse(raw) as Partial<BlackMarketState>;
    const validIds = new Set<string>(BLACK_MARKET_ITEMS.map((i) => i.id));
    const owned = Array.isArray(p.owned)
      ? p.owned.filter((id): id is BlackMarketItemId => typeof id === 'string' && validIds.has(id))
      : [];
    return {
      bucks: typeof p.bucks === 'number' && Number.isFinite(p.bucks) ? Math.max(0, Math.floor(p.bucks)) : 0,
      owned,
      bananaSales: typeof p.bananaSales === 'number' && Number.isFinite(p.bananaSales) ? Math.max(0, Math.floor(p.bananaSales)) : 0,
      quadSwipes: typeof p.quadSwipes === 'number' && Number.isFinite(p.quadSwipes) ? Math.max(0, Math.floor(p.quadSwipes)) : 0,
    };
  } catch {
    return defaultBlackMarketState();
  }
}

export function saveBlackMarket(state: BlackMarketState): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch { /* ignore private mode */ }
}

export function hasBlackMarketItem(state: BlackMarketState, id: BlackMarketItemId): boolean {
  return state.owned.includes(id);
}

export function hasBlackMarketHyper(state: BlackMarketState): boolean {
  return hasBlackMarketItem(state, 'hyper-ecu') || hasBlackMarketItem(state, 'stealth-scooter');
}

export function bananaSalePayout(state: BlackMarketState): number {
  return hasBlackMarketItem(state, 'banana-gold') ? 30 : 15;
}

export function quadSwipeCooldown(state: BlackMarketState): number {
  return hasBlackMarketItem(state, 'quad-gloves') ? 1.4 : 2.6;
}

export function recordBananaSale(state: BlackMarketState): number {
  const earned = bananaSalePayout(state);
  state.bucks += earned;
  state.bananaSales += 1;
  saveBlackMarket(state);
  return earned;
}

export function recordQuadSwipe(state: BlackMarketState, roll = Math.random()): number {
  const clamped = Math.max(0, Math.min(0.9999, roll));
  const boosted = hasBlackMarketItem(state, 'quad-gloves');
  const min = boosted ? 40 : 20;
  const max = boosted ? 65 : 40;
  const earned = min + Math.floor(clamped * (max - min + 1));
  state.bucks += earned;
  state.quadSwipes += 1;
  saveBlackMarket(state);
  return earned;
}

export interface PurchaseResult {
  ok: boolean;
  reason?: 'not_found' | 'already_owned' | 'insufficient_funds';
  item?: BlackMarketItem;
}

export function buyBlackMarketItem(state: BlackMarketState, id: BlackMarketItemId): PurchaseResult {
  const item = BLACK_MARKET_ITEMS.find((i) => i.id === id);
  if (!item) return { ok: false, reason: 'not_found' };
  if (state.owned.includes(id)) return { ok: false, reason: 'already_owned', item };
  if (state.bucks < item.price) return { ok: false, reason: 'insufficient_funds', item };
  state.bucks -= item.price;
  state.owned.push(id);
  saveBlackMarket(state);
  return { ok: true, item };
}

// ---------------------------------------------------------------------------
// 3D Scooter Black Market Stall
// ---------------------------------------------------------------------------

function makeNeonSignTexture(title: string, subtitle: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#0d0b18';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#39ff7a';
  g.lineWidth = 6;
  g.strokeRect(8, 8, c.width - 16, c.height - 16);
  g.fillStyle = '#39ff7a';
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(title, c.width / 2, 62);
  g.fillStyle = '#f038ff';
  g.font = 'bold 20px system-ui, sans-serif';
  g.fillText(subtitle, c.width / 2, 114);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface BlackMarketStall {
  group: THREE.Group;
  position: readonly [number, number];
  dispose(): void;
}

export function buildBlackMarketStall(groundAt: (x: number, z: number) => number): BlackMarketStall {
  const group = new THREE.Group();
  group.name = 'scooter-black-market';
  const [sx, sz] = BLACK_MARKET_POS;
  const sy = groundAt(sx, sz);
  group.position.set(sx, sy, sz);
  group.rotation.y = BLACK_MARKET_YAW;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const scooters: ScooterModel[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const darkMetal = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d2029, roughness: 0.55, metalness: 0.6 }));
  const tarpMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x241734, roughness: 0.85, metalness: 0.08 }));
  const crateMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x4b3b2c, roughness: 0.88 }));
  const neonGreen = trackMat(new THREE.MeshBasicMaterial({ color: 0x39ff7a }));
  const neonPink = trackMat(new THREE.MeshBasicMaterial({ color: 0xf038ff }));
  const hoodieMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x171922, roughness: 0.9 }));
  const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd4a17e, roughness: 0.75 }));
  const visorMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.15, metalness: 0.8 }));

  // Ground pad mat
  const pad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.8, 0.08, 4.6)), darkMetal);
  pad.position.set(0, 0.04, 0);
  group.add(pad);

  // 4 steel canopy posts
  const postGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 2.75, 8));
  for (const [px, pz] of [[-2.8, -1.6], [2.8, -1.6], [-2.8, 1.4], [2.8, 1.4]] as const) {
    const post = new THREE.Mesh(postGeo, darkMetal);
    post.position.set(px, 1.38, pz);
    group.add(post);
  }

  // Sloped dark tarp roof
  const roof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.1, 0.1, 3.6)), tarpMat);
  roof.position.set(0, 2.82, -0.1);
  roof.rotation.x = 0.08;
  group.add(roof);

  // Glowing neon LED tubes along front eaves
  const frontTube = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.8, 0.06, 0.06)), neonGreen);
  frontTube.position.set(0, 2.66, 1.66);
  group.add(frontTube);
  const sideTubeL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.06, 3.3)), neonPink);
  sideTubeL.position.set(-2.96, 2.72, -0.05);
  group.add(sideTubeL);
  const sideTubeR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.06, 3.3)), neonPink);
  sideTubeR.position.set(2.96, 2.72, -0.05);
  group.add(sideTubeR);

  // Hanging neon signboard facing +Z (outward front of stall)
  const signTex = makeNeonSignTexture('SCOOTER BLACK MARKET', 'HYPER ECUS * BANANA CASH');
  const signMat = signTex
    ? trackMat(new THREE.MeshBasicMaterial({ map: signTex }))
    : neonGreen;
  if (signTex) texs.push(signTex);
  const signBoard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.4, 0.96, 0.1)), darkMetal);
  signBoard.position.set(0, 2.25, 1.52);
  group.add(signBoard);
  const signFace = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(3.28, 0.86)), signMat);
  signFace.position.set(0, 2.25, 1.58);
  group.add(signFace);

  // Counter workbench + crates
  const counter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.2, 0.96, 0.9)), crateMat);
  counter.position.set(0, 0.52, 0.2);
  group.add(counter);

  // Glowing black-market ECU battery packs on counter
  const packGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.16, 0.22));
  const ledGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.04, 0.05));
  for (let i = 0; i < 3; i++) {
    const pack = new THREE.Mesh(packGeo, darkMetal);
    pack.position.set(-1.2 + i * 0.48, 1.08, 0.25);
    group.add(pack);
    const led = new THREE.Mesh(ledGeo, i === 1 ? neonPink : neonGreen);
    led.position.set(-1.2 + i * 0.48, 1.12, 0.37);
    group.add(led);
  }

  // Stacked spare wheels beside counter
  const tireGeo = trackGeo(new THREE.TorusGeometry(0.16, 0.055, 8, 14));
  for (let i = 0; i < 3; i++) {
    const tire = new THREE.Mesh(tireGeo, darkMetal);
    tire.rotation.x = Math.PI / 2;
    tire.position.set(2.35, 0.14 + i * 0.11, 0.3);
    group.add(tire);
  }

  // Shady hoodie dealer behind counter
  const dealer = new THREE.Group();
  dealer.position.set(0.35, 0.08, -0.68);
  const torso = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.48, 0.68, 0.28)), hoodieMat);
  torso.position.y = 1.18;
  dealer.add(torso);
  const legs = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.84, 0.24)), darkMetal);
  legs.position.y = 0.42;
  dealer.add(legs);
  const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.15, 10, 8)), skinMat);
  head.position.y = 1.66;
  dealer.add(head);
  const hood = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.185, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62)), hoodieMat);
  hood.position.set(0, 1.69, -0.02);
  dealer.add(hood);
  const shades = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.06, 0.08)), visorMat);
  shades.position.set(0, 1.68, 0.13);
  dealer.add(shades);
  group.add(dealer);

  // Two display black-market scooters parked out front on neon rings
  const ringGeo = trackGeo(new THREE.RingGeometry(0.55, 0.66, 20));
  const spots: readonly [number, number, number, 'lime' | 'slate'][] = [
    [-2.05, 1.78, 0.35, 'lime'],
    [2.05, 1.78, -0.35, 'slate'],
  ];
  for (const [dx, dz, dyaw, variant] of spots) {
    const ring = new THREE.Mesh(ringGeo, variant === 'lime' ? neonGreen : neonPink);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(dx, 0.09, dz);
    group.add(ring);
    const sc = new ScooterModel(variant);
    sc.group.position.set(dx, 0.08, dz);
    sc.group.rotation.y = dyaw;
    group.add(sc.group);
    scooters.push(sc);
  }

  return {
    group,
    position: BLACK_MARKET_POS,
    dispose() {
      group.removeFromParent();
      for (const s of scooters) s.dispose();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 3D Banana Man Costume & Throwable Banana Mesh
// ---------------------------------------------------------------------------

export interface BananaSuitHandle {
  group: THREE.Group;
  setGolden(golden: boolean): void;
  dispose(): void;
}

/** Curved wearable Banana Man costume that attaches directly to the player's avatar group. */
export function buildBananaSuit(): BananaSuitHandle {
  const group = new THREE.Group();
  group.name = 'banana-man-suit';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const peelMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffe135,
    roughness: 0.42,
    metalness: 0.06,
    emissive: 0x332800,
    emissiveIntensity: 0.18,
  }));
  const stemMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x4e351c, roughness: 0.85 }));
  const cutoutMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.95 }));

  // Curved vertical banana body (6 stacked angled segments forming a classic mascot curve)
  const segments: readonly [number, number, number, number, number][] = [
    // [y, zOffset, radiusTop, radiusBot, rotX]
    [0.52, -0.05, 0.28, 0.18, -0.22],
    [0.84, 0.0, 0.34, 0.28, -0.08],
    [1.18, 0.02, 0.35, 0.34, 0.0],
    [1.52, 0.0, 0.31, 0.35, 0.12],
    [1.82, -0.08, 0.21, 0.31, 0.28],
    [2.05, -0.19, 0.09, 0.21, 0.46],
  ];
  for (const [y, z, rt, rb, rx] of segments) {
    const seg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rt, rb, 0.36, 12)), peelMat);
    seg.position.set(0, y, z);
    seg.rotation.x = rx;
    group.add(seg);
  }

  // Top banana stem tip
  const topStem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.045, 0.085, 0.18, 8)), stemMat);
  topStem.position.set(0, 2.24, -0.29);
  topStem.rotation.x = 0.56;
  group.add(topStem);

  // Bottom banana tip
  const botTip = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.14, 0.24, 10)), stemMat);
  botTip.position.set(0, 0.28, -0.11);
  botTip.rotation.x = Math.PI - 0.34;
  group.add(botTip);

  // Front face cutout window
  const faceHole = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.16, 14)), cutoutMat);
  faceHole.position.set(0, 1.54, 0.33);
  group.add(faceHole);

  return {
    group,
    setGolden(golden: boolean) {
      peelMat.color.setHex(golden ? 0xffd700 : 0xffe135);
      peelMat.metalness = golden ? 0.55 : 0.06;
      peelMat.roughness = golden ? 0.22 : 0.42;
      peelMat.emissive.setHex(golden ? 0x6b4c00 : 0x332800);
      peelMat.emissiveIntensity = golden ? 0.35 : 0.18;
    },
    dispose() {
      group.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

/** Small 3D curved yellow banana projectile mesh. */
export function buildBananaMesh(): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const peel = new THREE.MeshStandardMaterial({ color: 0xffe135, roughness: 0.4 });
  const stem = new THREE.MeshStandardMaterial({ color: 0x4e351c, roughness: 0.85 });
  mats.push(peel, stem);

  const arcGeo = new THREE.TorusGeometry(0.16, 0.042, 8, 12, Math.PI * 0.72);
  geos.push(arcGeo);
  const body = new THREE.Mesh(arcGeo, peel);
  body.rotation.z = -Math.PI * 0.36;
  group.add(body);

  const tipGeo = new THREE.CylinderGeometry(0.018, 0.032, 0.06, 6);
  geos.push(tipGeo);
  const tip = new THREE.Mesh(tipGeo, stem);
  tip.position.set(0.14, 0.08, 0);
  tip.rotation.z = -0.5;
  group.add(tip);

  return {
    group,
    dispose() {
      group.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

export interface BananaProjectile {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  mesh: { group: THREE.Group; dispose(): void };
}

/** Advance a flying banana under gravity; returns true when expired or hit ground. */
export function stepBananaProjectile(
  b: BananaProjectile,
  dt: number,
  groundAt: (x: number, z: number) => number,
): boolean {
  b.age += dt;
  b.vy -= 13.5 * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
  b.mesh.group.position.set(b.x, b.y, b.z);
  b.mesh.group.rotation.x += dt * 11;
  b.mesh.group.rotation.y += dt * 6;
  const g = groundAt(b.x, b.z);
  return b.age > 2.4 || b.y <= g + 0.08;
}
