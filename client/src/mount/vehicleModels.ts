// Rideable Campus Bicycle & E-Scooter 3D models (pure Three.js, no Blender required).
// Both face -z with wheels resting at y = 0, matching BearModel's coordinate frame.
// Shared geometries/materials keep local + remote + parked vehicles cheap.
import * as THREE from 'three';

export type BikeVariant = 'blue' | 'red' | 'black';
export const BIKE_VARIANTS: readonly BikeVariant[] = ['blue', 'red', 'black'];

export type ScooterVariant = 'ucla' | 'lime' | 'slate';
export const SCOOTER_VARIANTS: readonly ScooterVariant[] = ['ucla', 'lime', 'slate'];

export type ScooterMode = 'eco' | 'sport' | 'sport+' | 'hyper';

export interface VehiclePoseInput {
  speed: number;
  steer: number;       // rad, + = turning left
  lean: number;        // rad, + = right side down
  slope: number;       // rad, + = uphill
  braking: boolean;
  pedalPhase: number;  // rad, for bike crank rotation
  mode?: ScooterMode;
  appear: number;      // 0..1 pop-in scale
}

const BIKE_COLORS: Record<BikeVariant, number> = {
  blue: 0x2774ae,
  red: 0xc0392b,
  black: 0x24282e,
};

const SCOOTER_COLORS: Record<ScooterVariant, { body: number; accent: number }> = {
  ucla: { body: 0x1e242b, accent: 0x2774ae },
  lime: { body: 0x1d2520, accent: 0x52c41a },
  slate: { body: 0x23262c, accent: 0xf59e0b },
};

const MODE_LED: Record<ScooterMode, number> = {
  eco: 0x38bdf8,
  sport: 0xffd100,
  'sport+': 0xff3b30,
  hyper: 0xf038ff,
};

function makeTube(a: [number, number, number], b: [number, number, number], r: number, mat: THREE.Material): THREE.Mesh {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
  mesh.position.copy(va).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  return mesh;
}

function makeWheel(radius: number, tireR: number, tireMat: THREE.Material, rimMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.TorusGeometry(radius - tireR, tireR, 8, 20), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius - tireR * 2.1, tireR * 0.45, 6, 18), rimMat);
  rim.rotation.y = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(tireR * 0.8, tireR * 0.8, 0.08, 8), rimMat);
  hub.rotation.z = Math.PI / 2;
  // Two crossed spoke bars so wheel rotation is visibly readable
  const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.015, (radius - tireR * 2) * 1.9, 0.02), rimMat);
  const s2 = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.02, (radius - tireR * 2) * 1.9), rimMat);
  g.add(tire, rim, hub, s1, s2);
  return g;
}

/** Articulated rideable campus bicycle (faces -z, wheels at y = 0). */
export class BikeModel {
  readonly group = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly fork = new THREE.Group();
  private readonly frontWheel: THREE.Group;
  private readonly rearWheel: THREE.Group;
  private readonly crank = new THREE.Group();
  private readonly saddleAnchor = new THREE.Object3D();
  private readonly mats: THREE.Material[] = [];
  private wheelAngle = 0;

  constructor(variant: BikeVariant = 'blue') {
    this.group.name = `bike:${variant}`;
    const frameMat = new THREE.MeshStandardMaterial({ color: BIKE_COLORS[variant], roughness: 0.42, metalness: 0.35 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.9, metalness: 0.05 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.32, metalness: 0.72 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.65, metalness: 0.25 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4a843, roughness: 0.3, metalness: 0.8 });
    this.mats.push(frameMat, tireMat, metalMat, darkMat, brassMat);

    const rWheel = 0.34;
    const zRear = 0.56, zFront = -0.56;
    this.rearWheel = makeWheel(rWheel, 0.036, tireMat, metalMat);
    this.rearWheel.position.set(0, rWheel, zRear);

    // Diamond frame
    const bb: [number, number, number] = [0, 0.32, 0.08];      // bottom bracket
    const seatTop: [number, number, number] = [0, 0.84, 0.24]; // seat tube top
    const headTop: [number, number, number] = [0, 0.86, -0.38];
    const headBot: [number, number, number] = [0, 0.66, -0.44];
    const rearHub: [number, number, number] = [0, rWheel, zRear];

    this.rig.add(
      this.rearWheel,
      makeTube(bb, seatTop, 0.022, frameMat),
      makeTube(seatTop, headTop, 0.02, frameMat),
      makeTube(bb, headBot, 0.024, frameMat),
      makeTube(headBot, headTop, 0.025, frameMat),
      makeTube(bb, [0.04, rearHub[1], rearHub[2]], 0.014, frameMat),
      makeTube(bb, [-0.04, rearHub[1], rearHub[2]], 0.014, frameMat),
      makeTube(seatTop, [0.04, rearHub[1], rearHub[2]], 0.014, frameMat),
      makeTube(seatTop, [-0.04, rearHub[1], rearHub[2]], 0.014, frameMat),
    );

    // Saddle
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 0.27), darkMat);
    saddle.position.set(0, 0.94, 0.27);
    this.rig.add(makeTube(seatTop, [0, 0.92, 0.26], 0.015, metalMat), saddle);
    this.saddleAnchor.position.set(0, 0.98, 0.26);
    this.rig.add(this.saddleAnchor);

    // Steering fork + front wheel + handlebars + bell
    this.fork.position.set(0, 0.78, -0.41);
    this.frontWheel = makeWheel(rWheel, 0.036, tireMat, metalMat);
    this.frontWheel.position.set(0, rWheel - 0.78, zFront - (-0.41));
    this.fork.add(
      this.frontWheel,
      makeTube([-0.045, 0, 0], [-0.045, rWheel - 0.78, zFront + 0.41], 0.015, frameMat),
      makeTube([0.045, 0, 0], [0.045, rWheel - 0.78, zFront + 0.41], 0.015, frameMat),
      makeTube([0, 0, 0], [0, 0.24, 0.03], 0.016, metalMat),
      makeTube([-0.28, 0.25, 0.06], [0.28, 0.25, 0.06], 0.014, metalMat),
    );
    // Grips + brass bell
    for (const sx of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 8), darkMat);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(sx * 0.24, 0.25, 0.06);
      this.fork.add(grip);
    }
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), brassMat);
    bell.position.set(0.12, 0.275, 0.05);
    this.fork.add(bell);
    this.rig.add(this.fork);

    // Crankset + pedals
    this.crank.position.set(...bb);
    const gear = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.015, 14), metalMat);
    gear.rotation.z = Math.PI / 2;
    gear.position.x = 0.055;
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.16, 0.025), metalMat);
    armL.position.set(-0.075, -0.07, 0);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.16, 0.025), metalMat);
    armR.position.set(0.075, 0.07, 0);
    const pedL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 0.07), darkMat);
    pedL.position.set(-0.12, -0.15, 0);
    const pedR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 0.07), darkMat);
    pedR.position.set(0.12, 0.15, 0);
    this.crank.add(gear, armL, armR, pedL, pedR);
    this.rig.add(this.crank);

    this.group.add(this.rig);
  }

  saddleWorld(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    return this.saddleAnchor.getWorldPosition(out);
  }

  update(dt: number, input: VehiclePoseInput): void {
    this.group.visible = input.appear > 0.01;
    const sc = Math.max(0.01, Math.min(1, input.appear));
    this.rig.scale.setScalar(sc);
    this.rig.rotation.z = -input.lean;
    this.rig.rotation.x = input.slope * 0.7;
    this.fork.rotation.y = Math.max(-0.55, Math.min(0.55, input.steer));
    this.wheelAngle -= (input.speed / 0.34) * dt;
    this.frontWheel.rotation.x = this.wheelAngle;
    this.rearWheel.rotation.x = this.wheelAngle;
    this.crank.rotation.x = -input.pedalPhase;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const mat of this.mats) mat.dispose();
  }
}

/** Articulated rideable campus e-scooter (faces -z, wheels at y = 0). */
export class ScooterModel {
  readonly group = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly stem = new THREE.Group();
  private readonly frontWheel: THREE.Group;
  private readonly rearWheel: THREE.Group;
  private readonly deckAnchor = new THREE.Object3D();
  private readonly ledMat: THREE.MeshStandardMaterial;
  private readonly tailMat: THREE.MeshStandardMaterial;
  private readonly mats: THREE.Material[] = [];
  private wheelAngle = 0;

  constructor(variant: ScooterVariant = 'ucla', engine: 'electric' | 'v8' = 'electric') {
    this.group.name = `scooter:${variant}`;
    const pal = SCOOTER_COLORS[variant];
    const bodyMat = new THREE.MeshStandardMaterial({ color: pal.body, roughness: 0.48, metalness: 0.42 });
    const accentMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.38, metalness: 0.3 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.95, metalness: 0.05 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x181a1e, roughness: 0.9, metalness: 0.05 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x9aa2ad, roughness: 0.35, metalness: 0.7 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff5d6, emissiveIntensity: 1.4, roughness: 0.2 });
    this.ledMat = new THREE.MeshStandardMaterial({ color: pal.accent, emissive: MODE_LED.eco, emissiveIntensity: 0.9, roughness: 0.3 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xff2d20, emissiveIntensity: 0.35, roughness: 0.3 });
    this.mats.push(bodyMat, accentMat, gripMat, tireMat, metalMat, headMat, this.ledMat, this.tailMat);

    const rW = 0.13;
    const zRear = 0.44, zFront = -0.44;
    this.rearWheel = makeWheel(rW, 0.032, tireMat, metalMat);
    this.rearWheel.position.set(0, rW, zRear);

    // Deck + grip tape + side LED accent strips + rear fender & brake taillight
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.055, 0.72), bodyMat);
    deck.position.set(0, 0.145, 0.02);
    deck.castShadow = true;
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.012, 0.62), gripMat);
    grip.position.set(0, 0.176, 0.04);
    for (const sx of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.022, 0.58), this.ledMat);
      strip.position.set(sx * 0.114, 0.145, 0.02);
      this.rig.add(strip);
    }
    const rearFender = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 0.22), accentMat);
    rearFender.position.set(0, 0.25, zRear - 0.02);
    rearFender.rotation.x = 0.22;
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, 0.03), this.tailMat);
    tail.position.set(0, 0.22, zRear + 0.09);

    this.deckAnchor.position.set(0, 0.18, 0.06);
    this.rig.add(this.rearWheel, deck, grip, rearFender, tail, this.deckAnchor);

    // Optional mini V8 gas engine block + 8 angled cylinders + twin exhaust pipes on rear deck
    if (engine === 'v8') {
      const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd9e1ec, roughness: 0.22, metalness: 0.88 });
      const blockMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.4, metalness: 0.55 });
      const glowExhaust = new THREE.MeshStandardMaterial({ color: 0xff6b1a, emissive: 0xff5500, emissiveIntensity: 1.4, roughness: 0.3 });
      this.mats.push(chromeMat, blockMat, glowExhaust);

      const v8 = new THREE.Group();
      v8.position.set(0, 0.25, 0.14);
      const block = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.26), blockMat);
      v8.add(block);
      const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.07, 0.18), chromeMat);
      scoop.position.set(0, 0.10, -0.02);
      v8.add(scoop);
      const cylGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.09, 6);
      for (const side of [-1, 1]) {
        for (let c = 0; c < 4; c++) {
          const cyl = new THREE.Mesh(cylGeo, chromeMat);
          cyl.position.set(side * 0.10, 0.04, -0.09 + c * 0.06);
          cyl.rotation.z = -side * 0.55;
          v8.add(cyl);
        }
        // Twin chrome exhaust pipes sweeping back
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.34, 8), chromeMat);
        pipe.rotation.x = Math.PI / 2 - 0.18;
        pipe.position.set(side * 0.13, 0.04, 0.20);
        v8.add(pipe);
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.04, 8), glowExhaust);
        tip.rotation.x = Math.PI / 2 - 0.18;
        tip.position.set(side * 0.13, 0.07, 0.37);
        v8.add(tip);
      }
      this.rig.add(v8);
    }

    // Steering column + front fork + wheel + handlebars + headlight + dash
    this.stem.position.set(0, 0.18, zFront + 0.06);
    this.frontWheel = makeWheel(rW, 0.032, tireMat, metalMat);
    this.frontWheel.position.set(0, rW - 0.18, -0.06);
    const pole = makeTube([0, 0, -0.04], [0, 0.96, 0.14], 0.024, accentMat);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.12, 10), bodyMat);
    collar.position.set(0, 0.08, -0.02);
    const bar = makeTube([-0.24, 0.97, 0.14], [0.24, 0.97, 0.14], 0.016, bodyMat);
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.025, 0.06), gripMat);
    dash.position.set(0, 0.99, 0.14);
    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.038, 0.04), headMat);
    headlight.position.set(0, 0.92, 0.10);
    for (const sx of [-1, 1]) {
      const g = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.12, 8), gripMat);
      g.rotation.z = Math.PI / 2;
      g.position.set(sx * 0.20, 0.97, 0.14);
      this.stem.add(g);
    }
    this.stem.add(this.frontWheel, pole, collar, bar, dash, headlight);
    this.rig.add(this.stem);
    this.group.add(this.rig);
  }

  deckWorld(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    return this.deckAnchor.getWorldPosition(out);
  }

  update(dt: number, input: VehiclePoseInput): void {
    this.group.visible = input.appear > 0.01;
    const sc = Math.max(0.01, Math.min(1, input.appear));
    this.rig.scale.setScalar(sc);
    this.rig.rotation.z = -input.lean;
    this.rig.rotation.x = input.slope * 0.7;
    this.stem.rotation.y = Math.max(-0.55, Math.min(0.55, input.steer));
    this.wheelAngle -= (input.speed / 0.13) * dt;
    this.frontWheel.rotation.x = this.wheelAngle;
    this.rearWheel.rotation.x = this.wheelAngle;
    const mode = input.mode ?? 'eco';
    this.ledMat.emissive.setHex(MODE_LED[mode]);
    this.ledMat.emissiveIntensity = mode === 'hyper' ? 2.6 : mode === 'sport+' ? 1.8 : mode === 'sport' ? 1.15 : 0.75;
    this.tailMat.emissiveIntensity = input.braking ? 2.4 : 0.35;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const mat of this.mats) mat.dispose();
  }
}
