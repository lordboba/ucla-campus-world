// Diddy Riese Cookies (926 Broxton Ave, Westwood Village) exterior storefront & cookie counter.
// Grabbing a cookie awards $10 BruinBucks!
import * as THREE from 'three';

export const DIDDY_RIESE_BUILDING_ID = 'way/425181774';
/** Exact Broxton Ave storefront entrance (facing +X across from Fox Bruin Theater). */
export const DIDDY_RIESE_POS: readonly [number, number] = [-293.0, 869.2];
export const DIDDY_RIESE_YAW = Math.PI / 2;
export const DIDDY_RIESE_PAYOUT = 10;

export const COOKIE_FLAVORS: readonly string[] = [
  'Warm Chocolate Chip Cookie',
  'White Chocolate Macadamia Cookie',
  'Candy M&M Cookie',
  'Snickerdoodle Cookie',
  'Oatmeal Raisin Cookie',
  'Cookies & Cream Ice Cream Sandwich',
];

function makeSignTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 144;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#5b1521';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#f8e6c2';
  g.lineWidth = 6;
  g.strokeRect(8, 8, c.width - 16, c.height - 16);
  g.fillStyle = '#fff5dc';
  g.font = 'bold 38px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('DIDDY RIESE', c.width / 2, 54);
  g.fillStyle = '#ffd166';
  g.font = 'bold 19px system-ui, sans-serif';
  g.fillText('COOKIES * 926 BROXTON AVE * +$10', c.width / 2, 104);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface DiddyRieseStorefront {
  group: THREE.Group;
  dispose(): void;
}

export function buildDiddyRieseStorefront(groundAt: (x: number, z: number) => number): DiddyRieseStorefront {
  const group = new THREE.Group();
  group.name = 'diddy-riese-cookies';
  const [sx, sz] = DIDDY_RIESE_POS;
  group.position.set(sx, groundAt(sx, sz), sz);
  group.rotation.y = DIDDY_RIESE_YAW;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const tg = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const tm = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const brickMat = tm(new THREE.MeshStandardMaterial({ color: 0x8d4a3a, roughness: 0.85 }));
  const creamMat = tm(new THREE.MeshStandardMaterial({ color: 0xf6ead4, roughness: 0.72 }));
  const awningMat = tm(new THREE.MeshStandardMaterial({ color: 0x6b1826, roughness: 0.78 }));
  const warmGlass = tm(new THREE.MeshStandardMaterial({ color: 0xffdfa8, emissive: 0x996022, emissiveIntensity: 0.55, roughness: 0.2 }));
  const cookieMat = tm(new THREE.MeshStandardMaterial({ color: 0xc98842, roughness: 0.75 }));
  const chipMat = tm(new THREE.MeshStandardMaterial({ color: 0x3b2214, roughness: 0.85 }));
  const counterMat = tm(new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.75 }));

  // Storefront facade wall
  const wall = new THREE.Mesh(tg(new THREE.BoxGeometry(5.6, 3.8, 0.4)), brickMat);
  wall.position.set(0, 1.9, -0.15);
  group.add(wall);

  // Warm illuminated bakery window & door
  const door = new THREE.Mesh(tg(new THREE.BoxGeometry(1.5, 2.35, 0.1)), warmGlass);
  door.position.set(-1.35, 1.18, 0.08);
  group.add(door);

  const displayWin = new THREE.Mesh(tg(new THREE.BoxGeometry(2.4, 1.85, 0.1)), warmGlass);
  displayWin.position.set(1.05, 1.55, 0.08);
  group.add(displayWin);

  // Burgundy & cream bakery awning
  const awning = new THREE.Mesh(tg(new THREE.BoxGeometry(5.8, 0.18, 1.5)), awningMat);
  awning.position.set(0, 2.9, 0.68);
  awning.rotation.x = 0.24;
  group.add(awning);
  const trim = new THREE.Mesh(tg(new THREE.BoxGeometry(5.82, 0.12, 0.08)), creamMat);
  trim.position.set(0, 2.74, 1.40);
  group.add(trim);

  // Illuminated Diddy Riese sign facing +Z (outward onto Broxton Ave)
  const signBox = new THREE.Mesh(tg(new THREE.BoxGeometry(4.5, 1.0, 0.12)), awningMat);
  signBox.position.set(0, 3.68, 0.22);
  group.add(signBox);
  const tex = makeSignTexture();
  const signFaceMat = tex ? tm(new THREE.MeshBasicMaterial({ map: tex })) : creamMat;
  if (tex) texs.push(tex);
  const signFace = new THREE.Mesh(tg(new THREE.PlaneGeometry(4.36, 0.88)), signFaceMat);
  signFace.position.set(0, 3.68, 0.30);
  group.add(signFace);

  // Sidewalk cookie display table with giant decorative cookies
  const table = new THREE.Mesh(tg(new THREE.BoxGeometry(1.4, 0.92, 0.65)), counterMat);
  table.position.set(1.25, 0.46, 1.05);
  group.add(table);
  const cookieGeo = tg(new THREE.CylinderGeometry(0.16, 0.16, 0.045, 12));
  const chipGeo = tg(new THREE.SphereGeometry(0.025, 6, 6));
  for (let i = 0; i < 3; i++) {
    const cx = 0.85 + i * 0.4;
    const cookie = new THREE.Mesh(cookieGeo, cookieMat);
    cookie.position.set(cx, 0.95, 1.05);
    group.add(cookie);
    for (const [dx, dz] of [[-0.06, -0.04], [0.05, 0.05], [0.04, -0.06]] as const) {
      const chip = new THREE.Mesh(chipGeo, chipMat);
      chip.position.set(cx + dx, 0.98, 1.05 + dz);
      group.add(chip);
    }
  }

  return {
    group,
    dispose() {
      group.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}
