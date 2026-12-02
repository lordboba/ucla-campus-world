// Entering a signature interior (Powell, Royce, Kerckhoff) by any of its exterior doors: the player stands inside,
// faces INTO the building along the door's inward normal, and the orbit camera behind the avatar stays inside the
// room with the avatar in view (interior/signature/compat.ts entrySpawn, nav.ts buildCollider's closed door leaves).
// Pure: the compiled layouts + their collision, the camera boom rule of player/controller.ts updateCamera.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ClassroomFile, Zone } from '../../shared/types.ts';
import { Campus } from '../src/data/campus.ts';
import { exitForEntrance } from '../src/interior/plan.ts';
import { compileSignature } from '../src/interior/signature/author.ts';
import kerckhoff from '../src/interior/signature/buildings/kerckhoff.ts';
import powell from '../src/interior/signature/buildings/powell.ts';
import royce from '../src/interior/signature/buildings/royce.ts';
import { ENTRY_FAR, ENTRY_NEAR, toInteriorPlan } from '../src/interior/signature/compat.ts';
import { buildWorld } from '../src/interior/signature/nav.ts';
import { SIG_AVATAR_HIDE } from '../src/interior/signature/system.ts';
import { EYE } from '../src/player/controller.ts';

const read = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')) as T;
const zone = read<Zone>('../public/world/ucla.json');
const campus = new Campus(zone, read<ClassroomFile>('../public/world/classrooms.json'));
/** Boom length indoors (interior/index.ts enterBuilding: min(camDist, 4.6)). */
const BOOM = 4.6;

describe('signature interiors: the view on entry', () => {
  for (const def of [powell, royce, kerckhoff]) {
    const building = zone.buildings.find((b) => b.id === def.buildingId)!;
    const L = compileSignature(def, { classrooms: campus.roomsOf(def.buildingId) });
    const W = buildWorld(L);
    const plan = toInteriorPlan(L, building, W);
    it(`${def.key}: every exterior door of the building leads to an authored exit`, () => {
      expect(building.entrances.length).toBeGreaterThan(0);
      expect(L.entrances.length).toBeGreaterThan(0);
      for (let i = 0; i < building.entrances.length; i++) expect(exitForEntrance(plan, i).spawn, `entrance ${i}`).toBeTruthy();
    });
    L.entrances.forEach((e, i) => {
      it(`${def.key} exit ${i} (${e.space}): inside, facing in, camera inside with the avatar in view`, () => {
        const s = plan.exits[i].spawn!;
        // the facing: the player's forward vector (yaw 0 = north = -z, PI/2 = west) is the door's inward normal
        const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
        expect(fx * e.inward[0] + fz * e.inward[1]).toBeGreaterThan(0.999);
        const d = (s.x - e.at[0]) * e.inward[0] + (s.z - e.at[1]) * e.inward[1];
        expect(d).toBeGreaterThanOrEqual(ENTRY_NEAR - 1e-6); expect(d).toBeLessThanOrEqual(ENTRY_FAR + 1e-6);
        // stands on the floor of the door's own space, clear of every solid, with free floor ahead
        const g = W.surfaces.ground(s.x, s.z, s.y + 0.05)!;
        expect(g?.surface.id).toBe(e.space);
        expect(g.h).toBeCloseTo(e.y, 2);
        expect(W.collider.resolveCircle({ x: s.x, z: s.z }, 0.4, s.y + 0.02)).toBe(false);
        for (const a of [0.5, 1, 1.5]) {
          const x = s.x + fx * a, z = s.z + fz * a;
          expect(W.surfaces.ground(x, z, s.y + 0.3), `floor ${a} m ahead`).toBeTruthy();
          expect(W.collider.resolveCircle({ x, z }, 0.3, (W.surfaces.ground(x, z, s.y + 0.3)?.h ?? s.y) + 0.02), `free ${a} m ahead`).toBe(false);
        }
        expect(W.collider.segmentCast(s.x, s.z, s.x + fx * 1.5, s.z + fz * 1.5, s.y + EYE, s.y + EYE)).toBe(1);
        // the camera (updateCamera): the boom runs from the eye back towards the door and is cut short by the closed door
        for (const pitch of [0, 0.15, 0.3]) {
          const cp = Math.cos(pitch), sp = Math.sin(pitch), ty = s.y + EYE;
          const hit = W.collider.segmentCast(s.x, s.z, s.x - fx * cp * BOOM, s.z - fz * cp * BOOM, ty, ty + sp * BOOM);
          const boom = hit < 1 ? Math.max(0.6, BOOM * hit - 0.35) : BOOM;
          const cx = s.x - fx * cp * boom, cz = s.z - fz * cp * boom;
          // inside: over the floor of the building (the door's space, on this side of the door plane)
          expect((cx - e.at[0]) * e.inward[0] + (cz - e.at[1]) * e.inward[1], `camera inside the door, pitch ${pitch}`).toBeGreaterThan(0.3);
          expect(W.surfaces.ground(cx, cz, s.y + 0.05)?.surface.id, `camera over the floor of ${e.space}`).toBe(e.space);
          expect(boom, `avatar in view, pitch ${pitch}`).toBeGreaterThan(SIG_AVATAR_HIDE);
        }
      });
    });
  }
});
