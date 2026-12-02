// scrimmage feature: while a stadium event runs at the Rose Bowl (the Game Day quest), two teams run a passing play
// on the field over and over (rosebowl/scrimmage.ts), so the crowd in the stands has something to cheer for.
// Players are the game's own avatar rig with a helmet. Test hook: window.__game.scrimmage { setTime(t), time() }.
import * as THREE from 'three';
import { Avatar } from '../../player/avatar.ts';
import type { RoseBowlHandle } from '../../rosebowl/index.ts';
import { ballAt, PLAY_PERIOD, poseAt, scrimmageRoster, type ScrimmagePose } from '../../rosebowl/scrimmage.ts';
import type { AppContext } from '../context.ts';
import { stadiumEventActive } from './ambient.ts';

/** Line of scrimmage, metres along the field's long axis from midfield: the whole play stays between the end zones. */
const LINE_U = -15;
const KIT = {
  home: { jersey: '#2774ae', helmet: '#ffd100' },
  away: { jersey: '#f4f4f4', helmet: '#1d2b4f' },
} as const;

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const roster = scrimmageRoster();
  let built: { group: THREE.Group; avatars: Avatar[]; ball: THREE.Mesh; scene: THREE.Scene } | null = null;
  let clock = 0;
  const pose: ScrimmagePose = { u: 0, v: 0, dir: 0, speed: 0 };

  const build = (scene: THREE.Scene) => {
    const group = new THREE.Group();
    group.name = 'scrimmage';
    const helmetGeo = new THREE.SphereGeometry(0.2, 14, 10);
    const helmets = { home: new THREE.MeshStandardMaterial({ color: KIT.home.helmet, roughness: 0.35, metalness: 0.3 }),
      away: new THREE.MeshStandardMaterial({ color: KIT.away.helmet, roughness: 0.35, metalness: 0.3 }) };
    const avatars = roster.map((p) => {
      const a = new Avatar(KIT[p.team].jersey);
      const helmet = new THREE.Mesh(helmetGeo, helmets[p.team]);
      helmet.position.y = 1.66; helmet.scale.set(1, 0.95, 1.12);
      a.group.add(helmet);
      group.add(a.group);
      return a;
    });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshStandardMaterial({ color: '#6b3a1e', roughness: 0.7 }));
    ball.scale.set(1, 1, 1.6);
    group.add(ball);
    scene.add(group);
    return { group, avatars, ball, scene };
  };

  game.addSystem((dt) => {
    const stadium = (ctx.services.get('rosebowl') as RoseBowlHandle | undefined)?.stadium;
    const scene = game.scenes.current, exterior = game.exterior('rosebowl');
    const on = !!stadium && game.state.zone === 'rosebowl' && !!exterior && scene === exterior && stadiumEventActive(ctx);
    if (built) built.group.visible = on;
    if (!on || !stadium || !exterior) return;
    if (!built || built.scene !== exterior.scene) built = build(exterior.scene);
    clock = (clock + dt) % PLAY_PERIOD;
    const f = stadium.model.f, y = stadium.baseY;
    const toWorld = (u: number, v: number, out: THREE.Vector3, h = 0) =>
      out.set(f.cx + f.lx * (u + LINE_U) + f.wx * v, y + h, f.cz + f.lz * (u + LINE_U) + f.wz * v);
    for (let i = 0; i < roster.length; i++) {
      const a = built.avatars[i];
      poseAt(roster[i], clock, pose);
      toWorld(pose.u, pose.v, a.group.position);
      const dx = f.lx * Math.cos(pose.dir) + f.wx * Math.sin(pose.dir), dz = f.lz * Math.cos(pose.dir) + f.wz * Math.sin(pose.dir);
      a.group.rotation.y = Math.atan2(-dx, -dz);
      a.update(dt, pose.speed > 3.5 ? 'run' : pose.speed > 0.3 ? 'walk' : 'idle', pose.speed);
    }
    const b = ballAt(roster, clock, pose);
    toWorld(b.u, b.v, built.ball.position, b.h);
  });

  ctx.testApi.scrimmage = {
    /** Jump the play to loop time t (s): 2 is the snap. */
    setTime: (t: number) => { clock = ((t % PLAY_PERIOD) + PLAY_PERIOD) % PLAY_PERIOD; },
    time: () => clock,
    visible: () => !!built?.group.visible,
  };
}
