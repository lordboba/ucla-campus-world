// Sky dome (gradient + sun disc shader), sun/ambient lights and distance fog.

import * as THREE from 'three';

export const SKY = { top: '#3f7fd0', horizon: '#cfe3f2', fog: '#c9ddec', sunDir: new THREE.Vector3(0.45, 0.72, 0.52).normalize() };
/** Draw distance: fog end / camera far plane. */
export const FOG_NEAR = 350;
export const FOG_FAR = 1700;

export interface Sky { group: THREE.Group; update(camera: THREE.Camera): void; }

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

  const hemi = new THREE.HemisphereLight('#dcebff', '#8a8468', 1.15);
  const sun = new THREE.DirectionalLight('#fff3dc', 2.1);
  sun.position.copy(SKY.sunDir).multiplyScalar(100);
  group.add(hemi, sun);

  scene.fog = new THREE.Fog(SKY.fog, FOG_NEAR, FOG_FAR);
  scene.background = new THREE.Color(SKY.fog);
  scene.add(group);
  return { group, update(camera) { dome.position.copy(camera.position); } };
}
