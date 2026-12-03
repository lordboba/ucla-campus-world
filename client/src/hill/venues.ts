// Real-world verified UCLA Hill venues: exterior architectural storefronts + signage + direct entrances
// for Hill Top Shop, Eclipse Gaming & Dev Lounge (Rieber Hall RH145), FEAST at Rieber, and all Hill dining halls,
// plus full walk-in 3D interiors for Hill Top Shop and Eclipse Gaming & Dev Lounge.
import * as THREE from 'three';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { Interactable, InteractionSystem } from '../player/interaction.ts';
import { CollisionGrid } from '../world/collision.ts';

export type HillVenueKind = 'shop' | 'gaming' | 'dining';

export interface HillVenueSpec {
  id: string;
  name: string;
  subtitle: string;
  kind: HillVenueKind;
  /** Dining venue id in world/dining.json (when kind === 'dining'). */
  diningId?: string;
  /** Host OSM building id in ucla.json. */
  buildingId: string;
  /** World-space position flush outside the host facade. */
  pos: readonly [number, number];
  /** Outward facing yaw in radians (local +Z faces outward toward the walkway). */
  yaw: number;
  /** Brand palette for awning, sign background, and accent trim. */
  awningColor: number;
  accentColor: number;
  signBg: string;
  signFg: string;
  /** Optional themed exterior props. */
  theme?: 'lanterns' | 'gaming' | 'shop' | 'bistro';
}

/**
 * Real-world verified UCLA Hill venue placements flush along each building's walkway/plaza facade:
 *   - Hill Top Shop: Delta Terrace / Sunset Village courtyard (directly opposite Cafe 1919)
 *   - Eclipse Gaming & Dev Lounge (RH145): Rieber Hall 1st floor facing Rieber Court
 *   - FEAST at Rieber: Rieber Hall dining wing facing Rieber Court
 *   - Bruin Plate & Bruin Cafe: Carnesale Commons / Sproul Hall plaza walkway
 *   - Rendezvous: Rieber Terrace ground floor facing Rieber Court
 *   - Cafe 1919: Delta Terrace (opposite Hill Top Shop)
 *   - The Study at Hedrick: Hedrick Hall ground floor
 *   - The Drey: Olympic Hall ground floor
 *   - De Neve Dining & Bruin Bowl: De Neve Commons facing De Neve Plaza
 *   - Epicuria at Covel: Covel Commons south plaza
 */
export const HILL_VENUES: readonly HillVenueSpec[] = [
  {
    id: 'hill-top-shop',
    name: 'Hill Top Shop',
    subtitle: 'UCLA STORE * SNACKS & MERCH',
    kind: 'shop',
    buildingId: 'way/422876540',
    pos: [-663.5, -206.5],
    yaw: -Math.PI / 2,
    awningColor: 0x2774ae,
    accentColor: 0xffd100,
    signBg: '#0c2c52',
    signFg: '#ffd100',
    theme: 'shop',
  },
  {
    id: 'gaming-lounge',
    name: 'Eclipse Gaming Lounge',
    subtitle: 'RIEBER HALL RH145 * PCS & CONSOLES',
    kind: 'gaming',
    buildingId: 'way/422876628',
    pos: [-725.8, -73.0],
    yaw: -Math.PI / 2,
    awningColor: 0x1e1633,
    accentColor: 0x38e8ff,
    signBg: '#120d24',
    signFg: '#38e8ff',
    theme: 'gaming',
  },
  {
    id: 'feast-rieber',
    name: 'FEAST at Rieber',
    subtitle: 'PAN-ASIAN RESIDENTIAL DINING',
    kind: 'dining',
    diningId: 'feast-rieber',
    buildingId: 'way/422876628',
    pos: [-725.8, -104.5],
    yaw: -Math.PI / 2,
    awningColor: 0x8f2424,
    accentColor: 0xf4c44e,
    signBg: '#2b1010',
    signFg: '#ffd97d',
    theme: 'lanterns',
  },
  {
    id: 'cafe-1919',
    name: 'Cafe 1919',
    subtitle: 'DELTA TERRACE * GELATO & PANINIS',
    kind: 'dining',
    diningId: 'cafe-1919',
    buildingId: 'way/422876540',
    pos: [-679.5, -206.5],
    yaw: Math.PI / 2,
    awningColor: 0x7b2d26,
    accentColor: 0xf5e6cc,
    signBg: '#2a1612',
    signFg: '#f8ead2',
    theme: 'bistro',
  },
  {
    id: 'bruin-plate',
    name: 'Bruin Plate',
    subtitle: 'CARNESALE COMMONS * HEALTHY DINING',
    kind: 'dining',
    diningId: 'bruin-plate',
    buildingId: 'way/422876661',
    pos: [-520.6, -114.5],
    yaw: Math.PI / 2,
    awningColor: 0x2e6f40,
    accentColor: 0xc5e898,
    signBg: '#142b1c',
    signFg: '#d6f5a3',
    theme: 'bistro',
  },
  {
    id: 'bruin-cafe',
    name: 'Bruin Cafe',
    subtitle: 'SPROUL HALL * COFFEE & GRAB-AND-GO',
    kind: 'dining',
    diningId: 'bruin-cafe',
    buildingId: 'way/422876661',
    pos: [-520.6, -88.0],
    yaw: Math.PI / 2,
    awningColor: 0x4a3222,
    accentColor: 0xffd100,
    signBg: '#241810',
    signFg: '#ffd100',
    theme: 'bistro',
  },
  {
    id: 'rendezvous',
    name: 'Rendezvous',
    subtitle: 'RIEBER COURT * EAST & WEST',
    kind: 'dining',
    diningId: 'rendezvous',
    buildingId: 'way/422876629',
    pos: [-745.0, -152.8],
    yaw: 0,
    awningColor: 0xc85525,
    accentColor: 0x2cb5a0,
    signBg: '#251714',
    signFg: '#ffb07c',
    theme: 'bistro',
  },
  {
    id: 'the-study',
    name: 'The Study at Hedrick',
    subtitle: 'HEDRICK HALL * LATE-NIGHT BAKERY',
    kind: 'dining',
    diningId: 'the-study',
    buildingId: 'way/422876571',
    pos: [-772.0, -267.0],
    yaw: 0,
    awningColor: 0x3b4d63,
    accentColor: 0xf4c44e,
    signBg: '#18212c',
    signFg: '#f4d58d',
    theme: 'bistro',
  },
  {
    id: 'the-drey',
    name: 'The Drey',
    subtitle: 'OLYMPIC HALL * GRAB-AND-GO',
    kind: 'dining',
    diningId: 'the-drey',
    buildingId: 'way/964842615',
    pos: [-855.0, -181.5],
    yaw: Math.PI / 2,
    awningColor: 0x265c73,
    accentColor: 0x9ee0ff,
    signBg: '#112530',
    signFg: '#a8e4ff',
  },
  {
    id: 'de-neve-plaza',
    name: 'De Neve & Bruin Bowl',
    subtitle: 'DE NEVE PLAZA * DINING & BOWLS',
    kind: 'dining',
    diningId: 'de-neve',
    buildingId: 'way/422876538',
    pos: [-555.0, 47.0],
    yaw: Math.PI,
    awningColor: 0x1e4d8c,
    accentColor: 0xffd100,
    signBg: '#102442',
    signFg: '#ffd100',
    theme: 'bistro',
  },
  {
    id: 'epicuria-covel',
    name: 'Epicuria at Covel',
    subtitle: 'COVEL COMMONS * MEDITERRANEAN',
    kind: 'dining',
    diningId: 'epicuria-covel',
    buildingId: 'way/422876537',
    pos: [-544.5, -198.2],
    yaw: 0,
    awningColor: 0x9c4a2f,
    accentColor: 0xf4d58d,
    signBg: '#2b1a14',
    signFg: '#f8e2b2',
    theme: 'bistro',
  },
];

function makeSignTexture(title: string, subtitle: string, bg: string, fg: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 144;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = fg;
  g.lineWidth = 6;
  g.strokeRect(8, 8, c.width - 16, c.height - 16);
  g.fillStyle = fg;
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(title.toUpperCase(), c.width / 2, 56);
  g.fillStyle = '#e6edf5';
  g.font = '600 18px system-ui, sans-serif';
  g.fillText(subtitle, c.width / 2, 104);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface HillStorefrontsHandle {
  group: THREE.Group;
  dispose(): void;
}

/** Builds all 3D exterior storefronts, awnings, signs, and patios for UCLA's Hill venues. */
export function buildHillStorefronts(groundAt: (x: number, z: number) => number): HillStorefrontsHandle {
  const root = new THREE.Group();
  root.name = 'hill-venue-storefronts';
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x262b35, roughness: 0.6, metalness: 0.45 }));
  const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7cb7d8, roughness: 0.18, metalness: 0.25, emissive: 0x28475a, emissiveIntensity: 0.35 }));
  const warmGlass = trackMat(new THREE.MeshStandardMaterial({ color: 0xf5d491, roughness: 0.22, metalness: 0.1, emissive: 0x8a5b1e, emissiveIntensity: 0.45 }));
  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7b5233, roughness: 0.78 }));
  const tableMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd8d3c8, roughness: 0.72 }));
  const lanternMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff5a36 }));
  const neonCyan = trackMat(new THREE.MeshBasicMaterial({ color: 0x38e8ff }));
  const neonPurple = trackMat(new THREE.MeshBasicMaterial({ color: 0xb94cff }));

  const facadeGeo = trackGeo(new THREE.BoxGeometry(5.6, 3.6, 0.42));
  const winGeo = trackGeo(new THREE.BoxGeometry(1.5, 2.1, 0.08));
  const doorGeo = trackGeo(new THREE.BoxGeometry(1.7, 2.35, 0.1));
  const awningGeo = trackGeo(new THREE.BoxGeometry(5.8, 0.16, 1.45));
  const signBoxGeo = trackGeo(new THREE.BoxGeometry(4.4, 0.96, 0.12));
  const signFaceGeo = trackGeo(new THREE.PlaneGeometry(4.28, 0.86));

  for (const v of HILL_VENUES) {
    const g = new THREE.Group();
    g.name = `hill-storefront:${v.id}`;
    const y = groundAt(v.pos[0], v.pos[1]);
    g.position.set(v.pos[0], y, v.pos[1]);
    g.rotation.y = v.yaw;

    const awningMat = trackMat(new THREE.MeshStandardMaterial({ color: v.awningColor, roughness: 0.75 }));
    const accentMat = trackMat(new THREE.MeshStandardMaterial({ color: v.accentColor, roughness: 0.45, metalness: 0.2 }));

    // Backing storefront wall flush against host building
    const wall = new THREE.Mesh(facadeGeo, frameMat);
    wall.position.set(0, 1.8, -0.18);
    g.add(wall);

    // Recessed double entrance doors + side windows
    const door = new THREE.Mesh(doorGeo, v.theme === 'gaming' ? glassMat : warmGlass);
    door.position.set(0, 1.18, 0.06);
    g.add(door);

    for (const sx of [-1.8, 1.8]) {
      const win = new THREE.Mesh(winGeo, v.theme === 'gaming' ? glassMat : warmGlass);
      win.position.set(sx, 1.42, 0.06);
      g.add(win);
    }

    // Sloped branded awning canopy
    const awning = new THREE.Mesh(awningGeo, awningMat);
    awning.position.set(0, 2.86, 0.65);
    awning.rotation.x = 0.22;
    g.add(awning);

    // Trim stripe on awning front
    const trim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.82, 0.1, 0.08)), accentMat);
    trim.position.set(0, 2.71, 1.35);
    g.add(trim);

    // Illuminated signboard above awning facing outward (+Z)
    const signBox = new THREE.Mesh(signBoxGeo, frameMat);
    signBox.position.set(0, 3.65, 0.22);
    g.add(signBox);
    const tex = makeSignTexture(v.name, v.subtitle, v.signBg, v.signFg);
    const faceMat = tex ? trackMat(new THREE.MeshBasicMaterial({ map: tex })) : accentMat;
    if (tex) texs.push(tex);
    const signFace = new THREE.Mesh(signFaceGeo, faceMat);
    signFace.position.set(0, 3.65, 0.30);
    g.add(signFace);

    // Venue-specific architectural details
    if (v.theme === 'lanterns') {
      // FEAST at Rieber: warm hanging Pan-Asian lanterns & timber planter boxes
      const lanternGeo = trackGeo(new THREE.SphereGeometry(0.18, 10, 8));
      for (const lx of [-2.0, -0.7, 0.7, 2.0]) {
        const lan = new THREE.Mesh(lanternGeo, lanternMat);
        lan.position.set(lx, 2.45, 1.15);
        g.add(lan);
      }
      const planterGeo = trackGeo(new THREE.BoxGeometry(1.1, 0.55, 0.5));
      for (const px of [-2.2, 2.2]) {
        const p = new THREE.Mesh(planterGeo, woodMat);
        p.position.set(px, 0.28, 0.95);
        g.add(p);
      }
    } else if (v.theme === 'gaming') {
      // Eclipse Gaming Lounge: neon cyan & purple LED bars framing the entrance
      const barV = trackGeo(new THREE.BoxGeometry(0.07, 2.55, 0.07));
      const barH = trackGeo(new THREE.BoxGeometry(5.6, 0.07, 0.07));
      const topBar = new THREE.Mesh(barH, neonCyan);
      topBar.position.set(0, 2.68, 1.38);
      g.add(topBar);
      for (const sx of [-1.02, 1.02]) {
        const side = new THREE.Mesh(barV, neonPurple);
        side.position.set(sx, 1.28, 0.14);
        g.add(side);
      }
    } else if (v.theme === 'bistro') {
      // Outdoor patio bistro table beside entrance
      const top = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 12)), tableMat);
      top.position.set(2.15, 0.76, 1.65);
      g.add(top);
      const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.08, 0.75, 8)), frameMat);
      leg.position.set(2.15, 0.38, 1.65);
      g.add(leg);
    } else if (v.theme === 'shop') {
      // Sidewalk Bruin Blue & Gold A-frame display stand
      const stand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.96, 0.18)), accentMat);
      stand.position.set(-2.35, 0.48, 1.55);
      stand.rotation.y = 0.32;
      g.add(stand);
    }

    root.add(g);
  }

  return {
    group: root,
    dispose() {
      root.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Walk-in 3D Interior: Hill Top Shop (UCLA Store on the Hill)
// ---------------------------------------------------------------------------

export interface HillRoomScene extends GameScene {
  readonly title: string;
  readonly spawn: { x: number; z: number; yaw: number };
  handleInteract(target: Interactable): boolean;
}

function addColliderBox(collider: CollisionGrid, x0: number, z0: number, x1: number, z1: number, top: number): void {
  collider.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, 0, top, 0);
}

function addRoomShell(
  scene: THREE.Scene,
  collider: CollisionGrid,
  w: number,
  d: number,
  h: number,
  floorColor: number,
  wallColor: number,
  ceilColor: number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
): void {
  const tg = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const tm = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const floor = new THREE.Mesh(tg(new THREE.PlaneGeometry(w, d)), tm(new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.72 })));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(w / 2, 0, d / 2);
  scene.add(floor);

  const ceil = new THREE.Mesh(tg(new THREE.PlaneGeometry(w, d)), tm(new THREE.MeshStandardMaterial({ color: ceilColor, roughness: 0.85 })));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(w / 2, h, d / 2);
  scene.add(ceil);

  const wallMat = tm(new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.78 }));
  const walls: readonly [number, number, number, number, number][] = [
    [w / 2, h / 2, 0.1, w, 0.2],       // north
    [w / 2, h / 2, d - 0.1, w, 0.2],   // south
    [0.1, h / 2, d / 2, 0.2, d],       // west
    [w - 0.1, h / 2, d / 2, 0.2, d],   // east
  ];
  for (const [x, y, z, bw, bd] of walls) {
    const mesh = new THREE.Mesh(tg(new THREE.BoxGeometry(bw, h, bd)), wallMat);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    addColliderBox(collider, x - bw / 2, z - bd / 2, x + bw / 2, z + bd / 2, h);
  }
}

export class HillShopScene implements HillRoomScene {
  readonly id = 'room:hill:hill-top-shop';
  readonly title = 'Hill Top Shop (UCLA Store)';
  readonly scene = new THREE.Scene();
  readonly collider = new CollisionGrid(2);
  readonly bounds: SceneBounds = { minX: 0.4, maxX: 13.6, minZ: 0.4, maxZ: 10.6 };
  readonly spawn = { x: 7.0, z: 9.4, yaw: 0 };

  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly texs: THREE.Texture[] = [];
  private readonly owner = 'hill:shop';

  constructor(
    private readonly interactions: InteractionSystem,
    private readonly onExit: () => void,
    private readonly onToast: (msg: string) => void,
  ) {
    this.scene.background = new THREE.Color(0xdbe8f4);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8b9bb0, 1.25);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xfff8e8, 0.8);
    dir.position.set(7, 8, 5);
    this.scene.add(dir);

    const w = 14, d = 11, h = 3.8;
    addRoomShell(this.scene, this.collider, w, d, h, 0xd8dce2, 0xf2f4f7, 0xeef2f7, this.geos, this.mats);

    const tg = <T extends THREE.BufferGeometry>(g: T): T => { this.geos.push(g); return g; };
    const tm = <T extends THREE.Material>(m: T): T => { this.mats.push(m); return m; };

    const bruinBlue = tm(new THREE.MeshStandardMaterial({ color: 0x2774ae, roughness: 0.55 }));
    const bruinGold = tm(new THREE.MeshStandardMaterial({ color: 0xffd100, roughness: 0.45 }));
    const shelfMat = tm(new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.6 }));
    const coolerMat = tm(new THREE.MeshStandardMaterial({ color: 0x9bd7f2, roughness: 0.2, emissive: 0x295d75, emissiveIntensity: 0.45 }));
    const snackColors = [0xe85d4a, 0x3eb489, 0xf4a236, 0x7b5cd6, 0x2f8be6].map((c) => tm(new THREE.MeshStandardMaterial({ color: c, roughness: 0.65 })));

    // Bruin Blue accent wall stripe
    const stripe = new THREE.Mesh(tg(new THREE.BoxGeometry(w - 0.5, 0.45, 0.06)), bruinBlue);
    stripe.position.set(w / 2, 3.1, 0.24);
    this.scene.add(stripe);

    // Back wall sign
    const signTex = makeSignTexture('HILL TOP SHOP', 'UCLA STORE * SNACKS * APPAREL * ESSENTIALS', '#0c2c52', '#ffd100');
    if (signTex) {
      this.texs.push(signTex);
      const sign = new THREE.Mesh(tg(new THREE.PlaneGeometry(5.2, 1.3)), tm(new THREE.MeshBasicMaterial({ map: signTex })));
      sign.position.set(w / 2, 2.75, 0.28);
      this.scene.add(sign);
    }

    // Back wall illuminated cold beverage coolers
    for (let i = 0; i < 4; i++) {
      const cx = 2.6 + i * 2.9;
      const body = new THREE.Mesh(tg(new THREE.BoxGeometry(2.2, 2.2, 0.7)), shelfMat);
      body.position.set(cx, 1.1, 0.62);
      this.scene.add(body);
      const glass = new THREE.Mesh(tg(new THREE.BoxGeometry(1.95, 1.75, 0.08)), coolerMat);
      glass.position.set(cx, 1.2, 0.98);
      this.scene.add(glass);
      addColliderBox(this.collider, cx - 1.1, 0.25, cx + 1.1, 1.02, 2.2);
    }

    // 3 center snack & essentials gondolas
    for (let i = 0; i < 3; i++) {
      const gx = 3.2 + i * 3.8;
      const rack = new THREE.Mesh(tg(new THREE.BoxGeometry(0.95, 1.65, 3.6)), shelfMat);
      rack.position.set(gx, 0.83, 5.1);
      this.scene.add(rack);
      addColliderBox(this.collider, gx - 0.5, 3.25, gx + 0.5, 6.95, 1.65);

      // Stocked colorful snack items on both sides
      const boxGeo = tg(new THREE.BoxGeometry(0.24, 0.24, 0.34));
      for (let s = 0; s < 6; s++) {
        const item = new THREE.Mesh(boxGeo, snackColors[(i + s) % snackColors.length]);
        item.position.set(gx + (s % 2 === 0 ? -0.42 : 0.42), 0.72 + (s % 3) * 0.38, 3.65 + s * 0.55);
        this.scene.add(item);
      }
    }

    // UCLA Apparel rack on west wall
    const apparel = new THREE.Mesh(tg(new THREE.BoxGeometry(0.65, 1.8, 3.2)), bruinBlue);
    apparel.position.set(0.7, 0.9, 5.2);
    this.scene.add(apparel);
    const goldAccent = new THREE.Mesh(tg(new THREE.BoxGeometry(0.68, 0.28, 3.22)), bruinGold);
    goldAccent.position.set(0.7, 1.45, 5.2);
    this.scene.add(goldAccent);
    addColliderBox(this.collider, 0.3, 3.5, 1.05, 6.85, 1.8);

    // Checkout counter near front-east
    const counter = new THREE.Mesh(tg(new THREE.BoxGeometry(2.6, 1.02, 0.85)), bruinBlue);
    counter.position.set(11.6, 0.51, 8.4);
    this.scene.add(counter);
    const reg = new THREE.Mesh(tg(new THREE.BoxGeometry(0.45, 0.36, 0.35)), shelfMat);
    reg.position.set(11.6, 1.18, 8.35);
    this.scene.add(reg);
    addColliderBox(this.collider, 10.25, 7.95, 12.95, 8.85, 1.1);

    // Exit door frame on south wall
    const door = new THREE.Mesh(tg(new THREE.BoxGeometry(1.9, 2.4, 0.14)), bruinBlue);
    door.position.set(7.0, 1.2, 10.82);
    this.scene.add(door);
  }

  enter(): void {
    this.interactions.removeByOwner(this.owner);
    this.interactions.add({
      id: 'hill-shop:exit', kind: 'hillRoom', owner: this.owner,
      x: 7.0, z: 10.2, radius: 2.2, prompt: 'Exit Hill Top Shop', data: { action: 'exit' },
    });
    this.interactions.add({
      id: 'hill-shop:snacks', kind: 'hillRoom', owner: this.owner,
      x: 7.0, z: 5.1, radius: 2.4, prompt: 'Browse snacks & late-night ramen', data: { action: 'snacks' },
    });
    this.interactions.add({
      id: 'hill-shop:coolers', kind: 'hillRoom', owner: this.owner,
      x: 7.0, z: 1.5, radius: 2.4, prompt: 'Grab an iced coffee or boba', data: { action: 'drink' },
    });
    this.interactions.add({
      id: 'hill-shop:checkout', kind: 'hillRoom', owner: this.owner,
      x: 11.4, z: 7.4, radius: 2.2, prompt: 'Tap BruinCard at checkout', data: { action: 'checkout' },
    });
  }

  exit(): void {
    this.interactions.removeByOwner(this.owner);
  }

  update(): void { /* static interior */ }
  groundAt(): number { return 0; }

  handleInteract(target: Interactable): boolean {
    if (target.owner !== this.owner) return false;
    const action = (target.data as { action?: string } | undefined)?.action;
    if (action === 'exit') { this.onExit(); return true; }
    if (action === 'snacks') { this.onToast('Picked up spicy ramen, Pocky, and trail mix from the Hill Top Shop!'); return true; }
    if (action === 'drink') { this.onToast('Grabbed a cold brew and brown sugar boba from the cooler.'); return true; }
    if (action === 'checkout') { this.onToast('BruinCard EasyPay accepted! Thanks for shopping at the Hill Top Shop.'); return true; }
    return false;
  }

  dispose(): void {
    this.interactions.removeByOwner(this.owner);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.scene.clear();
  }
}

// ---------------------------------------------------------------------------
// Walk-in 3D Interior: Eclipse Gaming & Dev Lounge (Rieber Hall RH145)
// ---------------------------------------------------------------------------

export class GamingLoungeScene implements HillRoomScene {
  readonly id = 'room:hill:gaming-lounge';
  readonly title = 'Eclipse Gaming & Dev Lounge (RH145)';
  readonly scene = new THREE.Scene();
  readonly collider = new CollisionGrid(2);
  readonly bounds: SceneBounds = { minX: 0.4, maxX: 15.6, minZ: 0.4, maxZ: 11.6 };
  readonly spawn = { x: 8.0, z: 10.4, yaw: 0 };

  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly texs: THREE.Texture[] = [];
  private readonly owner = 'hill:gaming';

  constructor(
    private readonly interactions: InteractionSystem,
    private readonly onExit: () => void,
    private readonly onToast: (msg: string) => void,
  ) {
    this.scene.background = new THREE.Color(0x0c0e18);
    const hemi = new THREE.HemisphereLight(0x88b4ff, 0x2c1b47, 0.95);
    this.scene.add(hemi);
    const accent = new THREE.PointLight(0x38e8ff, 2.2, 18);
    accent.position.set(5, 3.2, 5);
    this.scene.add(accent);
    const accent2 = new THREE.PointLight(0xc84bff, 2.2, 18);
    accent2.position.set(11, 3.2, 6);
    this.scene.add(accent2);

    const w = 16, d = 12, h = 3.8;
    addRoomShell(this.scene, this.collider, w, d, h, 0x1a1d28, 0x141724, 0x10131e, this.geos, this.mats);

    const tg = <T extends THREE.BufferGeometry>(g: T): T => { this.geos.push(g); return g; };
    const tm = <T extends THREE.Material>(m: T): T => { this.mats.push(m); return m; };

    const deskMat = tm(new THREE.MeshStandardMaterial({ color: 0x232736, roughness: 0.5, metalness: 0.35 }));
    const chairMat = tm(new THREE.MeshStandardMaterial({ color: 0x1a1c24, roughness: 0.7 }));
    const couchMat = tm(new THREE.MeshStandardMaterial({ color: 0x2d3247, roughness: 0.85 }));
    const neonCyan = tm(new THREE.MeshBasicMaterial({ color: 0x38e8ff }));
    const neonPurple = tm(new THREE.MeshBasicMaterial({ color: 0xc84bff }));
    const screenColors = [0x29c7ff, 0x9b5cff, 0x39ff7a, 0xff5a8a].map((c) => tm(new THREE.MeshBasicMaterial({ color: c })));

    // Ceiling RGB perimeter strips
    const stripN = new THREE.Mesh(tg(new THREE.BoxGeometry(w - 1, 0.08, 0.08)), neonCyan);
    stripN.position.set(w / 2, h - 0.15, 0.35);
    this.scene.add(stripN);
    const stripS = new THREE.Mesh(tg(new THREE.BoxGeometry(w - 1, 0.08, 0.08)), neonPurple);
    stripS.position.set(w / 2, h - 0.15, d - 0.35);
    this.scene.add(stripS);

    // Neon Lounge Wall Sign
    const signTex = makeSignTexture('ECLIPSE GAMING & DEV LOUNGE', 'RIEBER HALL RH145 * CUSTOM PCS * PS5 * RACING SIM', '#110d24', '#38e8ff');
    if (signTex) {
      this.texs.push(signTex);
      const sign = new THREE.Mesh(tg(new THREE.PlaneGeometry(6.0, 1.45)), tm(new THREE.MeshBasicMaterial({ map: signTex })));
      sign.position.set(w / 2, 2.75, 0.28);
      this.scene.add(sign);
    }

    // 2 rows of 4 high-end gaming PC stations (8 rigs total)
    const deskGeo = tg(new THREE.BoxGeometry(5.6, 0.08, 0.95));
    const monGeo = tg(new THREE.BoxGeometry(0.68, 0.42, 0.04));
    const towerGeo = tg(new THREE.BoxGeometry(0.24, 0.46, 0.42));
    const seatGeo = tg(new THREE.BoxGeometry(0.48, 0.5, 0.48));
    const backGeo = tg(new THREE.BoxGeometry(0.48, 0.72, 0.1));

    for (let row = 0; row < 2; row++) {
      const rz = 3.2 + row * 3.1;
      const desk = new THREE.Mesh(deskGeo, deskMat);
      desk.position.set(4.5, 0.76, rz);
      this.scene.add(desk);
      addColliderBox(this.collider, 1.65, rz - 0.5, 7.35, rz + 0.5, 1.3);

      for (let i = 0; i < 4; i++) {
        const px = 2.4 + i * 1.4;
        const mon = new THREE.Mesh(monGeo, screenColors[(row * 4 + i) % screenColors.length]);
        mon.position.set(px, 1.06, rz - 0.18);
        this.scene.add(mon);
        const tower = new THREE.Mesh(towerGeo, deskMat);
        tower.position.set(px + 0.48, 1.03, rz - 0.1);
        this.scene.add(tower);
        const chair = new THREE.Mesh(seatGeo, chairMat);
        chair.position.set(px, 0.42, rz + 0.72);
        this.scene.add(chair);
        const back = new THREE.Mesh(backGeo, i % 2 === 0 ? neonCyan : neonPurple);
        back.position.set(px, 0.86, rz + 0.94);
        this.scene.add(back);
      }
    }

    // Console Couch Zone (east side: big-screen TV + PS5/Xbox + couch)
    const tv = new THREE.Mesh(tg(new THREE.BoxGeometry(0.12, 1.45, 2.5)), screenColors[0]);
    tv.position.set(15.65, 1.65, 4.6);
    this.scene.add(tv);
    const consoleStand = new THREE.Mesh(tg(new THREE.BoxGeometry(0.65, 0.55, 2.6)), deskMat);
    consoleStand.position.set(15.25, 0.28, 4.6);
    this.scene.add(consoleStand);
    addColliderBox(this.collider, 14.85, 3.25, 15.7, 5.95, 1.0);

    const couch = new THREE.Mesh(tg(new THREE.BoxGeometry(1.05, 0.72, 3.1)), couchMat);
    couch.position.set(12.2, 0.36, 4.6);
    this.scene.add(couch);
    addColliderBox(this.collider, 11.65, 3.0, 12.75, 6.2, 0.8);

    // Racing Simulator Cockpit (southeast corner)
    const rigBase = new THREE.Mesh(tg(new THREE.BoxGeometry(1.1, 0.28, 1.9)), deskMat);
    rigBase.position.set(13.2, 0.14, 8.8);
    this.scene.add(rigBase);
    const rigScreen = new THREE.Mesh(tg(new THREE.BoxGeometry(0.95, 0.52, 0.08)), screenColors[2]);
    rigScreen.position.set(13.2, 1.15, 7.95);
    this.scene.add(rigScreen);
    const rigSeat = new THREE.Mesh(tg(new THREE.BoxGeometry(0.55, 0.85, 0.55)), neonPurple);
    rigSeat.position.set(13.2, 0.65, 9.25);
    this.scene.add(rigSeat);
    addColliderBox(this.collider, 12.6, 7.8, 13.8, 9.8, 1.2);

    // 2 Retro Arcade Cabinets along north-east wall
    for (let i = 0; i < 2; i++) {
      const ax = 10.6 + i * 1.45;
      const cab = new THREE.Mesh(tg(new THREE.BoxGeometry(0.85, 1.85, 0.75)), deskMat);
      cab.position.set(ax, 0.93, 0.85);
      this.scene.add(cab);
      const crt = new THREE.Mesh(tg(new THREE.BoxGeometry(0.65, 0.55, 0.06)), screenColors[(i + 1) % screenColors.length]);
      crt.position.set(ax, 1.32, 1.24);
      this.scene.add(crt);
      addColliderBox(this.collider, ax - 0.45, 0.45, ax + 0.45, 1.28, 1.85);
    }

    // Exit door frame on south wall
    const door = new THREE.Mesh(tg(new THREE.BoxGeometry(1.9, 2.4, 0.14)), neonCyan);
    door.position.set(8.0, 1.2, 11.82);
    this.scene.add(door);
  }

  enter(): void {
    this.interactions.removeByOwner(this.owner);
    this.interactions.add({
      id: 'hill-gaming:exit', kind: 'hillRoom', owner: this.owner,
      x: 8.0, z: 11.2, radius: 2.2, prompt: 'Exit Eclipse Gaming Lounge', data: { action: 'exit' },
    });
    this.interactions.add({
      id: 'hill-gaming:pc', kind: 'hillRoom', owner: this.owner,
      x: 4.5, z: 4.6, radius: 2.5, prompt: 'Queue up on a custom RGB gaming PC', data: { action: 'pc' },
    });
    this.interactions.add({
      id: 'hill-gaming:console', kind: 'hillRoom', owner: this.owner,
      x: 11.4, z: 4.6, radius: 2.5, prompt: 'Play Smash & Mario Kart on the console couch', data: { action: 'console' },
    });
    this.interactions.add({
      id: 'hill-gaming:sim', kind: 'hillRoom', owner: this.owner,
      x: 12.1, z: 8.8, radius: 2.4, prompt: 'Hop in the Racing Simulator', data: { action: 'sim' },
    });
    this.interactions.add({
      id: 'hill-gaming:arcade', kind: 'hillRoom', owner: this.owner,
      x: 11.3, z: 1.9, radius: 2.2, prompt: 'Play the retro arcade cabinet', data: { action: 'arcade' },
    });
  }

  exit(): void {
    this.interactions.removeByOwner(this.owner);
  }

  update(): void { /* static interior */ }
  groundAt(): number { return 0; }

  handleInteract(target: Interactable): boolean {
    if (target.owner !== this.owner) return false;
    const action = (target.data as { action?: string } | undefined)?.action;
    if (action === 'exit') { this.onExit(); return true; }
    if (action === 'pc') { this.onToast('Logged into an Eclipse RH145 custom PC rig at 240 FPS!'); return true; }
    if (action === 'console') { this.onToast('3-stocked your roommate on the Rieber RH145 console couch!'); return true; }
    if (action === 'sim') { this.onToast('Set a new lap record on the Eclipse Racing Simulator!'); return true; }
    if (action === 'arcade') { this.onToast('New high score on the retro arcade cabinet!'); return true; }
    return false;
  }

  dispose(): void {
    this.interactions.removeByOwner(this.owner);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.scene.clear();
  }
}
