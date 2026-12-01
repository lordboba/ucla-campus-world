import * as THREE from 'three';
import { canvasTexture, disposeTree, GeoBatch, hash01, rectRing } from './_rooms_util.ts';
import { batchMesh, cheerRobot, pepperBench, strut } from './sciExhibits.ts';

// A walkable excerpt of the suite. Axes follow the landmark-room convention (door at 0,0, facing -z).
// HED project photographs and the sources for individual exhibits are in data/interiors/refs/sci-romela.md.
export const SCI_LAB_ROOM = { width: 16, depth: 20, height: 3.55, doorWidth: 1.9 };
type Solid = { ring: [number, number][]; bottom: number; top: number };
const offWhite = '#f4f2eb', steel = '#737c7d', maple = '#e8c291', charcoal = '#2e3439';

// Baked contact shade keeps the benches grounded even on the phone preset with shadows disabled.
function workshopFloor(width: number, depth: number, solids: Solid[]) {
  const tex = canvasTexture(768, 960, (ctx, w, h) => {
    const sx = w / width, sz = h / depth;
    ctx.fillStyle = '#afafab'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c9caca'; ctx.fillRect(w / 2 - sx * 1.725, 0, sx * 3.45, h);
    for (let i = 0; i < 32000; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(88,86,79,.07)' : 'rgba(255,255,252,.09)';
      ctx.fillRect(hash01(i, 13) * w, hash01(i, 23) * h, 1.6, 1.4);
    }
    const glow = ctx.createLinearGradient(0, 0, 0.48 * w, 0);
    glow.addColorStop(0, 'rgba(255,252,237,.30)'); glow.addColorStop(1, 'rgba(255,252,237,0)');
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = glow; const y = i * 2.17 * sz;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w * .51, y + sz);
      ctx.lineTo(w * .51, y + sz * 2.7); ctx.lineTo(0, y + sz * 1.7); ctx.fill();
    }
    for (const { ring } of solids) {
      const x = Math.min(...ring.map(p => p[0])), z = Math.min(...ring.map(p => p[1]));
      const dx = Math.max(...ring.map(p => p[0])) - x, dz = Math.max(...ring.map(p => p[1])) - z;
      ctx.shadowColor = 'rgba(36,39,38,.6)'; ctx.shadowBlur = 9;
      ctx.fillStyle = 'rgba(44,48,48,.17)';
      ctx.fillRect((x + width / 2) * sx, (depth + z) * sz, dx * sx, dz * sz);
    }
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshStandardMaterial({
    map: tex, color: tex ? '#ffffff' : '#adaeac', roughness: .64,
  }));
  mesh.position.set(0, .009, -depth / 2); mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function woodGrain(batch: GeoBatch, x: number, y: number, z: number, width: number, depth: number): void {
  for (let i = 1; i < 8; i++) {
    batch.box(x - width / 2 + width * i / 8, y, z, 0.009, 0.002, depth, '#cfac81');
  }
}

/** Photos show joined maple worktops on square steel legs and black casters. */
function rollingBench(batch: GeoBatch, x: number, z: number, width: number, depth: number): void {
  batch.box(x, 0.905, z, width, 0.09, depth, maple);
  woodGrain(batch, x, 0.951, z, width, depth);
  for (const side of [-1, 1]) {
    const xx = x + side * (width / 2 - 0.14);
    batch.box(xx, 0.29, z, 0.044, 0.05, depth - 0.23, steel);
    for (const end of [-1, 1]) {
      const zz = z + end * (depth / 2 - 0.13);
      batch.box(xx, 0.51, zz, 0.052, 0.76, 0.052, steel);
      batch.box(xx, 0.105, zz, 0.068, 0.075, 0.06, '#bdc2bc');
      batch.sphere(xx + 0.02, 0.057, zz, 0.057, charcoal, 1);
    }
  }
}

function workStool(batch: GeoBatch, x: number, z: number): void {
  batch.cyl(x, 0.32, z, 0.032, 0.039, 0.5, 10, steel);
  batch.cyl(x, 0.56, z, 0.244, 0.218, 0.075, 16, charcoal);
  batch.arcTube(x, 0.24, z, 0.2, 0, Math.PI * 2, 16, 0.019, 0.018, steel);
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    const end: [number, number, number] = [x + 0.27 * Math.cos(angle), 0.07, z + 0.27 * Math.sin(angle)];
    strut(batch, [x, 0.14, z], end, 0.021, charcoal);
    batch.sphere(end[0], 0.044, end[2], 0.044, charcoal, 0);
  }
}

function monitor(batch: GeoBatch, x: number, z: number): void {
  batch.box(x, 0.973, z, 0.34, 0.042, 0.21, charcoal);
  batch.box(x, 1.1, z, 0.044, 0.25, 0.045, steel);
  batch.box(x, 1.38, z, 0.71, 0.42, 0.047, charcoal);
  batch.box(x, 1.38, z + 0.025, 0.66, 0.369, 0.006, '#203c50');
  for (let i = 0; i < 11; i++) {
    const xx = x - 0.24 + i * 0.047, yy = 1.37 + Math.sin(i * 0.6) * 0.082;
    batch.sphere(xx, yy, z + 0.035, 0.012, '#76cfc5', 0);
    if (i < 10) strut(batch, [xx, yy, z + 0.032], [xx + 0.047, 1.37 + Math.sin((i + 1) * 0.6) * 0.082, z + 0.032], 0.005, '#6dc2bb');
  }
  batch.box(x, 0.968, z + 0.32, 0.42, 0.035, 0.14, '#444c51');
}

/** Draw only room and exhibit identifiers. Lighting and lettering stay usable without external assets. */
function nameplate(group: THREE.Group, title: string, subtitle: string, x: number, y: number, z: number, width: number): void {
  const tex = canvasTexture(1024, 200, (ctx, w, h) => {
    ctx.fillStyle = '#154565'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffcc38'; ctx.fillRect(0, 0, 13, h);
    ctx.fillStyle = '#fff'; ctx.font = '600 70px Helvetica, Arial, sans-serif'; ctx.fillText(title, 36, 94, w - 72);
    ctx.fillStyle = '#d5e5e9'; ctx.font = '38px Helvetica, Arial, sans-serif'; ctx.fillText(subtitle, 38, 158, w - 76);
  });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, width * 200 / 1024), new THREE.MeshBasicMaterial({ color: tex ? 0xffffff : 0x154565, map: tex, toneMapped: false }));
  panel.name = title;
  panel.position.set(x, y, z); group.add(panel);
}

export function buildSciLab() {
  const { width, depth, height, doorWidth } = SCI_LAB_ROOM;
  const half = width / 2;
  const group = new THREE.Group(), ceiling = new THREE.Group();
  group.name = 'Boelter robotics collaborative space'; ceiling.name = 'Service grid and luminaires';
  const architecture = new GeoBatch(), furniture = new GeoBatch(), overhead = new GeoBatch(), lights = new GeoBatch();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.76 });
  const colliders: Solid[] = [];
  const solid = (x: number, z: number, w: number, d: number, top: number) =>
    colliders.push({ ring: rectRing(x - w / 2, z - d / 2, x + w / 2, z + d / 2), bottom: -0.04, top });
  function wall(x: number, z: number, w: number, d: number, color = offWhite): void {
    architecture.box(x, height / 2, z, w, height, d, color);
    solid(x, z, w, d, height);
  }
  architecture.box(0, -0.07, -depth / 2, width + 0.22, 0.14, depth + 0.22, '#a6a7a2');
  // Light circulation strip (the entry opening continues straight into the workshop).
  architecture.box(0, 0.003, -depth / 2, 3.45, 0.006, depth, '#c5c6c4');
  overhead.box(0, height + 0.08, -depth / 2, width + 0.2, 0.16, depth + 0.2, '#dfdfd7');
  wall(0, -depth - 0.09, width + 0.36, 0.18);
  wall(half + 0.09, -depth / 2, 0.18, depth, '#eeede8');
  wall(-half - 0.09, -depth / 2, 0.18, depth);
  for (const side of [-1, 1]) wall(side * (width + doorWidth) / 4, 0.085, (width - doorWidth) / 2, 0.17);
  architecture.box(0, 1.06, 0.076, doorWidth, 2.12, 0.07, '#a3b6bf');
  architecture.box(0, 1.38, 0.032, doorWidth - 0.19, 1.21, 0.013, '#5786a0');
  architecture.box(0, 1.0, 0.006, doorWidth - 0.12, 0.04, 0.04, steel);

  // Entry glazing: blue panes in thin channels with visible mullions and headers.
  const glass = new THREE.MeshBasicMaterial({ color: '#007bcf', transparent: true, opacity: 0.80, blending: THREE.MultiplyBlending, depthWrite: false });
  for (const side of [-1, 1]) {
    const x = side * 1.88;
    architecture.box(x, 3.16, -2.46, 0.17, 0.77, 4.92, offWhite);
    for (const y of [0.065, 2.78]) architecture.box(x, y, -2.46, 0.065, 0.06, 4.92, steel);
    for (let i = 0; i <= 3; i++) architecture.box(x, 1.41, -1.64 * i, 0.055, 2.73, 0.035, steel);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.027, 2.68, 4.9), glass);
    pane.position.set(x, 1.42, -2.46); group.add(pane);
    solid(x, -2.46, 0.10, 4.92, 2.8);
  }

  // Diffused daylight, successive window lights and low west-side cabinets.
  const windowLight = new GeoBatch();
  for (let i = 0; i < 9; i++) {
    const z = -1.08 - i * 2.17;
    architecture.box(-half + 0.037, 2.05, z, 0.082, 1.91, 2.16, '#a4a9a6');
    windowLight.box(-half + 0.087, 2.08, z, 0.026, 1.73, 2.02, i % 3 === 1 ? '#cfdedc' : '#dfebef');
    architecture.box(-half + 0.11, 2.65, z, 0.036, 0.036, 2.06, '#afb7b9');
    architecture.box(-half + 0.32, 0.49, z, 0.63, 0.91, 2.13, '#dddeda');
    architecture.box(-half + 0.35, 0.97, z, 0.7, 0.066, 2.16, '#bdc4c1');
    architecture.box(-half + 0.648, 0.8, z, 0.025, 0.026, 0.19, steel);
  }
  solid(-half + 0.32, -depth / 2, 0.65, depth, 1);
  // Rear measurement wall with a partial yellow return and a charcoal calibration grid.
  architecture.box(-4.9, 1.72, -depth + 0.02, 6.16, 3.44, 0.04, '#f3be29');
  for (let i = 0; i <= 12; i++) architecture.box(-1.48 + i * 0.64, 1.65, -depth + 0.032, 0.014, 3.20, 0.018, '#858784');
  for (let i = 0; i <= 5; i++) architecture.box(2.36, 0.05 + i * 0.64, -depth + 0.036, 7.68, 0.014, 0.018, '#858784');
  architecture.box(7.14, 1.72, -depth + 0.025, 1.7, 3.44, 0.05, '#185891');
  architecture.box(half - 0.022, 1.68, -10.2, 0.045, 3.36, 4.7, '#edbd31');
  for (const z of [-5.2, -12.4, -18.2]) {
    for (const x of [-6.9, 6.9]) {
      architecture.box(x, height / 2, z, 0.42, height, 0.54, offWhite);
      solid(x, z, 0.42, 0.54, height);
    }
  }
  // The architects describe a 4' x 6' service grid over the open workshop bays.
  for (let i = -6; i <= 6; i++) overhead.box(i * 1.219, 3.37, -depth / 2, 0.041, 0.081, depth, offWhite);
  for (let i = 0; i < 11; i++) overhead.box(0, 3.37, -0.55 - i * 1.829, width, 0.07, 0.04, offWhite);
  for (const x of [-5.45, 0, 5.45]) {
    strut(overhead, [x - 0.44, 3.50, -0.1], [x - 0.44, 3.50, -19.9], 0.113, '#d2d4ce');
    for (const z of [-3.2, -8.7, -14.2, -18.5]) {
      overhead.box(x, 3.2, z, 0.12, 0.085, 2.73, steel);
      lights.box(x, 3.147, z, 0.11, 0.023, 2.69, '#fffcf0');
    }
  }
  for (const x of [-4.55, 4.55]) {
    for (const z of [-7.7, -12.3, -16.8]) {
      overhead.cyl(x, 2.96, z, 0.013, 0.013, 0.81, 6, charcoal);
      overhead.box(x, 2.48, z, 0.095, 0.135, 0.10, charcoal);
    }
  }

  function bench(x: number, z: number, w: number, d: number): void {
    rollingBench(furniture, x, z, w, d); solid(x, z, w, d, 0.95);
  }
  function stool(x: number, z: number): void {
    workStool(furniture, x, z); solid(x, z, 0.47, 0.47, 0.62);
  }
  // Open workstation islands leave the photographed continuous aisle and two passages around the display.
  for (const x of [-4.55, 4.55]) {
    for (const z of [-7.7, -12.3, -16.8]) {
      bench(x, z, 3.12, 1.40);
      stool(x - 0.69, z + 1.15);
      if (x < 0 && z === -7.7) pepperBench(furniture, x, 0.955, z);
      else {
        monitor(furniture, x - 0.55, z - 0.22);
        furniture.box(x + 0.79, 1.012, z + 0.27, 0.49, 0.12, 0.33, '#38556d');
        furniture.arcTube(x + 0.5, 0.97, z - 0.15, 0.21, 0, Math.PI * 1.6, 16, 0.023, 0.022, '#b67549');
      }
    }
  }
  nameplate(group, 'SCI Laboratory', 'ObstaDiff  /  Pepper-reaching experiment', -4.55, 0.78, -6.985, 1.85);
  nameplate(group, 'Structures–Computer Interaction', 'SCI Laboratory   /   Robotics Collaborative Space', -4.85, 2.08, -depth + 0.052, 4.98);

  const islandZ = -7.5, islandWidth = 3.08;
  furniture.box(0, 0.49, islandZ, islandWidth, 0.98, 1.29, '#d5b088');
  for (let i = 0; i < 36; i++) {
    const shade = ['#d6b28f', '#e1c09d', '#c9a580', '#d9b897', '#d4b391'][i % 5]!;
    furniture.box(-islandWidth / 2 + (i + 0.5) * islandWidth / 36, 0.50, islandZ + 0.649, islandWidth / 36, 0.92, 0.012, shade);
  }
  furniture.box(0, 1.01, islandZ, islandWidth + 0.06, 0.06, 1.34, maple);
  woodGrain(furniture, 0, 1.041, islandZ, islandWidth, 1.32);
  solid(0, islandZ, islandWidth + 0.06, 1.36, 1.04);
  const robot = cheerRobot(material);
  robot.group.position.set(0, 1.044, islandZ + 0.05);
  nameplate(group, 'RoMeLa', 'Humanoid robotics   /   Eight Clap', 0, 0.80, islandZ + 0.662, 1.35);
  // Low steel demonstrator chassis on the display, alongside the cheer robot.
  furniture.box(-0.95, 1.235, islandZ - 0.12, 0.43, 0.14, 0.28, '#414b54');
  for (const side of [-1, 1]) for (const end of [-1, 1]) {
    const x = -0.95 + side * 0.18, z = islandZ - 0.12 + end * 0.10;
    strut(furniture, [x, 1.22, z], [x + side * 0.11, 1.17, z + end * 0.06], 0.028, steel);
    strut(furniture, [x + side * 0.11, 1.17, z + end * 0.06], [x + side * 0.16, 1.065, z + end * 0.08], 0.022, charcoal);
  }
  // The glass entry looks into a robot bay on one side and a small discussion space on the other.
  const rackX = 4.65, rackZ = -3.2;
  for (const side of [-1, 1]) {
    const x = rackX + side * 0.78;
    furniture.box(x, 1.23, rackZ, 0.075, 2.32, 0.084, '#acb4b5');
    furniture.box(x, 0.13, rackZ, 0.095, 0.075, 1.13, steel);
    for (const end of [-1, 1]) {
      strut(furniture, [x, .16, rackZ + end * .5], [x, .74, rackZ], .02, steel);
      furniture.sphere(x, .063, rackZ + end * .48, .062, charcoal, 1);
    }
  }
  furniture.box(rackX, 2.36, rackZ, 1.7, .09, .1, steel);
  const rig = cheerRobot(material).group;
  rig.name = 'Suspended walking prototype'; rig.scale.setScalar(1.42);
  rig.rotation.y = 2.62; rig.position.set(rackX, .25, rackZ);
  for (const side of [-1, 1]) strut(furniture, [rackX, 2.32, rackZ], [rackX + side * .23, 1.32, rackZ], .015, '#313a42');
  solid(rackX,rackZ,1.66,1.14,2.42);
  group.add(rig);
  for (const x of [-4.1, -5.55]) {
    furniture.cyl(x, .22, -2.65, .33, .33, .44, 24, '#1187af');
    solid(x,-2.65,.65,.65,.44);
  }
  furniture.box(-4.8,.63,-3.27,1.12,.052,.69,maple);
  furniture.cyl(-4.8,.315,-3.27,.066,.11,.62,12,steel);
  solid(-4.8,-3.27,1.12,.69,.66);
  ceiling.add(batchMesh(overhead, material, 'Ceiling and services'), batchMesh(lights, new THREE.MeshBasicMaterial({ vertexColors: true }), 'Linear lamps'));
  group.add(batchMesh(architecture, material, 'Suite shell'), batchMesh(furniture, material, 'Lab furniture and prototypes'),
    batchMesh(windowLight, new THREE.MeshBasicMaterial({ vertexColors: true }), 'Daylight windows'), workshopFloor(width, depth, colliders), ceiling, robot.group);
  const daylight = new THREE.DirectionalLight('#fff9ef', 1.5);
  daylight.position.set(-7, 7, -7); daylight.target.position.set(0, 0, -10);
  group.add(new THREE.HemisphereLight('#f5faff', '#e5e4de', 2.05), daylight, daylight.target);
  return { group, ceiling, colliders, setCheerTime: robot.setCheerTime, dispose: () => disposeTree(group) };
}
