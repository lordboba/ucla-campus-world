// Sky dome (gradient + sun disc shader), sun/ambient lights, sun shadows and distance fog.
// Lighting is a late-afternoon sun low in the west-north-west: warm key light with real
// shadows (a shadow map that follows the player, plus a ground shadow catcher because the
// flat ground layers are unlit) against a cooler sky fill, so facades read with depth.

import * as THREE from 'three';

/** Sun direction for azimuth (degrees clockwise from north) and elevation; x = east, z = south. */
export function sunDirection(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg), el = THREE.MathUtils.degToRad(elevationDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

export const SKY = { top: '#3f7fd0', horizon: '#d9e4ee', fog: '#cfdbe6', sunDir: sunDirection(300, 22) };
/** Half-size (m) of the square around the player that receives sun shadows. */
export const SHADOW_RANGE = 80;
/** Draw distance: fog end / camera far plane. */
export const FOG_NEAR = 350;
export const FOG_FAR = 1700;

export interface Sky { group: THREE.Group; sun: THREE.DirectionalLight; update(camera: THREE.Camera, focusX?: number, focusZ?: number): void; }

export function buildSky(scene: THREE.Scene): Sky {
  const group = new THREE.Group();
  group.name = 'sky';
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color(SKY.top) }, horizon: { value: new THREE.Color(SKY.horizon) },
      sunDir: { value: SKY.sunDir },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(horizon, top, pow(h, 0.55));
        float s = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.95, 0.8) * (pow(s, 600.0) * 1.5 + pow(s, 12.0) * 0.18);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 24, 12), mat);
  dome.renderOrder = -100; dome.frustumCulled = false;
  group.add(dome);

  // cool sky fill + warm low key light: shadowed sides go blue-grey, lit sides glow
  const hemi = new THREE.HemisphereLight('#bcd3f2', '#6d6152', 0.95);
  const sun = new THREE.DirectionalLight('#ffd9ad', 2.9);
  sun.position.copy(SKY.sunDir).multiplyScalar(150);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -SHADOW_RANGE; sc.right = sc.top = SHADOW_RANGE;
  sc.near = 1; sc.far = 400;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  group.add(hemi, sun, sun.target);

  // The ground layers are unlit (MeshBasicMaterial), so shadows on lawns, roads and paths are
  // drawn by a transparent catcher that follows the shadow map.
  const catcher = new THREE.Mesh(
    new THREE.PlaneGeometry(SHADOW_RANGE * 2, SHADOW_RANGE * 2).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ color: '#1f2a44', opacity: 0.5, depthWrite: false }),
  );
  catcher.name = 'shadow-catcher';
  catcher.receiveShadow = true;
  catcher.position.y = 0.015;
  group.add(catcher);

  scene.fog = new THREE.Fog(SKY.fog, FOG_NEAR, FOG_FAR);
  scene.background = new THREE.Color(SKY.fog);
  scene.add(group);
  // snap the shadow frustum to whole texels so shadow edges do not crawl while walking
  const texel = (SHADOW_RANGE * 2) / sun.shadow.mapSize.x;
  return {
    group, sun,
    update(camera, focusX = camera.position.x, focusZ = camera.position.z) {
      dome.position.copy(camera.position);
      const cx = Math.round(focusX / texel) * texel, cz = Math.round(focusZ / texel) * texel;
      sun.target.position.set(cx, 0, cz);
      sun.position.set(cx + SKY.sunDir.x * 150, SKY.sunDir.y * 150, cz + SKY.sunDir.z * 150);
      catcher.position.x = cx; catcher.position.z = cz;
    },
  };
}
