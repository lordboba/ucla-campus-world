// Shared fixtures for the tunnel tests: the published world/tunnels.json (and the campus buildings).
import type { TunnelFile, Zone } from '../../../shared/types.ts';
import tunnelsRaw from '../../public/world/tunnels.json?raw';
import uclaRaw from '../../public/world/ucla.json?raw';
import { buildTunnelCollision, type TunnelCollider } from '../../src/tunnels/collision.ts';
import { buildTunnelDecor, type TunnelDecor } from '../../src/tunnels/decor.ts';
import { buildTunnelLayout, type TunnelLayout } from '../../src/tunnels/layout.ts';
import { TunnelNav } from '../../src/tunnels/nav.ts';

export const realFile = JSON.parse(tunnelsRaw) as TunnelFile;
export const uclaZone = JSON.parse(uclaRaw) as Zone;

let cache: { layout: TunnelLayout; collider: TunnelCollider; decor: TunnelDecor; nav: TunnelNav } | null = null;
export function real(): { layout: TunnelLayout; collider: TunnelCollider; decor: TunnelDecor; nav: TunnelNav } {
  if (!cache) {
    const layout = buildTunnelLayout(realFile);
    const collider = buildTunnelCollision(layout);
    const decor = buildTunnelDecor(layout);
    for (const s of decor.stamps) collider.addPillar(s.x, s.z, 0.26, s.y, s.y + 1);
    cache = { layout, collider, decor, nav: new TunnelNav(layout) };
  }
  return cache;
}

/** A small hand-made network: a trunk with a T junction, a chamber, a ramp up to a "real" underpass and a dead end. */
export function fixtureFile(): TunnelFile {
  return {
    generatedAt: 'test', zone: 'ucla',
    disclaimer: 'Every node and segment marked source "procedural" is an imaginative approximation and is NOT the real UCLA tunnel layout.',
    attribution: '© OpenStreetMap contributors (ODbL)',
    nodes: [
      { id: 'a', pos: [0, 0], y: -5, kind: 'access', accessKind: 'basement-door', buildingId: 'way/1', label: '↑ Test Hall', surfacePos: [-2.5, 0] },
      { id: 'j', pos: [40, 0], y: -5, kind: 'junction', label: 'Test Trunk / Side lateral' },
      { id: 'c', pos: [80, 0], y: -5.5, kind: 'chamber', label: 'Test Vault', size: [10, 8, 4] },
      { id: 'd', pos: [40, 30], y: -4.6, kind: 'deadend', label: 'Dead end' },
      { id: 'p', pos: [120, 0], y: 0, kind: 'access', accessKind: 'portal', label: '↑ test portal (daylight)', surfacePos: [120, 0], osmNodeId: 'node/1' },
      { id: 'q', pos: [150, 0], y: 0, kind: 'access', accessKind: 'portal', label: '↑ test portal (daylight)', surfacePos: [150, 0], osmNodeId: 'node/2' },
      { id: 'h', pos: [80, -30], y: -5.5, kind: 'access', accessKind: 'hatch', label: '↑ Test Lawn (hatch)', surfacePos: [80, -30] },
    ],
    segments: [
      { id: 's1', a: 'a', b: 'j', points: [[0, 0], [40, 0]], length: 40, width: 3, height: 2.6, source: 'procedural', kind: 'utility', role: 'trunk', name: 'Test Trunk' },
      { id: 's2', a: 'j', b: 'c', points: [[40, 0], [80, 0]], length: 40, width: 3, height: 2.6, source: 'procedural', kind: 'utility', role: 'trunk', name: 'Test Trunk' },
      { id: 's3', a: 'j', b: 'd', points: [[40, 0], [40, 30]], length: 30, width: 2.4, height: 2.6, source: 'procedural', kind: 'utility', role: 'lateral', name: 'Side lateral' },
      { id: 's4', a: 'c', b: 'p', points: [[80, 0], [120, 0]], length: 40, width: 2.4, height: 2.6, source: 'procedural', kind: 'service', role: 'link', name: 'Service link' },
      { id: 's5', a: 'p', b: 'q', points: [[120, 0], [150, 0]], length: 30, width: 5, height: 3, source: 'osm', kind: 'underpass', osmId: 'way/9', name: 'Test Road' },
      { id: 's6', a: 'c', b: 'h', points: [[80, 0], [80, -18], [80, -30]], length: 30, width: 2.4, height: 2.6, source: 'procedural', kind: 'service', role: 'spur', name: 'Lawn Spur' },
    ],
    passages: [], culverts: [],
    stamps: [{ id: 'stamp/test', nodeId: 'c', name: 'Test Vault', note: 'fixture' }, { id: 'stamp/end', nodeId: 'd', name: 'The End', note: 'fixture' }],
  };
}

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
