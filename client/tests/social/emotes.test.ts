import { describe, expect, it } from 'vitest';
import { EMOTE_IDS, LOOPING_EMOTES } from '../../../shared/social.ts';
import {
  EIGHT_CLAP, EMOTES, EmotePlayback, FADE_IN_S, clapCloseness, eightClapBeats, emoteWeight, getEmote, movementCancelsEmote, sampleEmote,
} from '../../src/social/emotes.ts';
import { POSE_KEYS, createPose, lerpPose, poseIsFinite, setNeutral, squat } from '../../src/social/pose.ts';
import { applyPose, createTestAvatarGroup, findRig } from '../../src/social/rig.ts';
import * as THREE from 'three';

describe('emote catalogue', () => {
  it('has one definition per protocol id with sane metadata', () => {
    expect(EMOTES.map((e) => e.id)).toEqual([...EMOTE_IDS]);
    expect(EMOTES).toHaveLength(11);
    for (const e of EMOTES) {
      expect(e.label.length).toBeGreaterThan(1);
      expect(e.glyph.length).toBeLessThanOrEqual(4);
      expect(e.loop).toBe(LOOPING_EMOTES.has(e.id));
      expect(e.loop ? e.duration === Infinity : e.duration > 1 && e.duration < 6).toBe(true);
    }
  });
  it('every pose is finite, bounded and deterministic over the whole timeline', () => {
    const a = createPose(), b = createPose();
    for (const e of EMOTES) {
      const end = Number.isFinite(e.duration) ? e.duration : 12;
      for (let t = 0; t <= end; t += 0.05) {
        sampleEmote(e.id, t, a); sampleEmote(e.id, t, b);
        expect(poseIsFinite(a)).toBe(true);
        expect(a).toEqual(b);
        for (const k of POSE_KEYS) expect(Math.abs(a[k])).toBeLessThanOrEqual(k === 'bodyY' || k === 'bodyZ' ? 0.9 : Math.PI + 0.01);
      }
    }
  });
  it('every emote actually moves the avatar away from neutral', () => {
    const p = createPose(), n = createPose();
    for (const e of EMOTES) {
      let max = 0;
      for (let t = 0.3; t < 2; t += 0.1) { sampleEmote(e.id, t, p); for (const k of POSE_KEYS) max = Math.max(max, Math.abs(p[k] - n[k])); }
      expect(max, e.id).toBeGreaterThan(0.3);
    }
  });
  it('the two dances are different and periodic', () => {
    const a = createPose(), b = createPose();
    sampleEmote('dance-shuffle', 0.7, a); sampleEmote('dance-bounce', 0.7, b);
    expect(a).not.toEqual(b);
    sampleEmote('dance-shuffle', 0.3, a); sampleEmote('dance-shuffle', 0.3 + 1.2, b);
    for (const k of POSE_KEYS) expect(a[k]).toBeCloseTo(b[k], 6);
    sampleEmote('dance-bounce', 0.3, a); sampleEmote('dance-bounce', 0.3 + 2, b);
    for (const k of POSE_KEYS) expect(a[k]).toBeCloseTo(b[k], 6);
  });
});

describe('8-clap', () => {
  it('has exactly eight evenly spaced claps before the cheer', () => {
    const beats = eightClapBeats();
    expect(beats).toHaveLength(8);
    for (let i = 1; i < 8; i++) expect(beats[i] - beats[i - 1]).toBeCloseTo(EIGHT_CLAP.interval, 9);
    expect(beats[7]).toBeLessThan(EIGHT_CLAP.cheerFrom);
    for (const t of beats) expect(clapCloseness(t)).toBeCloseTo(1, 6);
    for (let i = 0; i < 7; i++) expect(clapCloseness((beats[i] + beats[i + 1]) / 2)).toBeCloseTo(0, 6);
    // count the peaks numerically
    let peaks = 0, prev = 0, rising = false;
    for (let t = 0; t < EIGHT_CLAP.duration; t += 0.005) { const c = clapCloseness(t); if (c > prev) rising = true; else if (rising && c < prev && prev > 0.9) { peaks++; rising = false; } prev = c; }
    expect(peaks).toBe(8);
    expect(clapCloseness(EIGHT_CLAP.cheerFrom + 0.3)).toBe(0);
  });
  it('hands are together on the beat, apart between, and both arms are up in the cheer', () => {
    const p = createPose(), beats = eightClapBeats();
    sampleEmote('eight-clap', beats[3], p);
    const closed = p.armLZ - p.armRZ;
    expect(p.armLZ).toBeCloseTo(-p.armRZ, 9);
    sampleEmote('eight-clap', beats[3] + EIGHT_CLAP.interval / 2, p);
    expect(p.armLZ - p.armRZ).toBeLessThan(closed - 0.5);
    sampleEmote('eight-clap', EIGHT_CLAP.cheerFrom + 0.6, p);
    expect(p.armLX).toBeGreaterThan(2.5); expect(p.armRX).toBeGreaterThan(2.5);
    expect(getEmote('eight-clap').duration).toBe(EIGHT_CLAP.duration);
  });
});

describe('emote timing / sync', () => {
  it('weight fades in, holds, fades out and is 0 after the end', () => {
    expect(emoteWeight('wave', 0)).toBe(0);
    expect(emoteWeight('wave', FADE_IN_S / 2)).toBeGreaterThan(0);
    expect(emoteWeight('wave', FADE_IN_S / 2)).toBeLessThan(1);
    expect(emoteWeight('wave', 1)).toBe(1);
    expect(emoteWeight('wave', 2.39)).toBeLessThan(0.1);
    expect(emoteWeight('wave', 2.4)).toBe(0);
    expect(emoteWeight('wave', -1)).toBe(0);
    expect(emoteWeight('dance-bounce', 500)).toBe(1);
    expect(emoteWeight('dance-bounce', 500, 500, 0.1)).toBeLessThan(1);
    expect(emoteWeight('dance-bounce', 500, 500, 1)).toBe(0);
    // a late joiner fades in from when they first saw it
    expect(emoteWeight('dance-bounce', 500, 0.05)).toBeLessThan(0.5);
  });
  it('two clients given the same (id, startMs) show the same pose at the same server time', () => {
    const local = new EmotePlayback(), remote = new EmotePlayback();
    const a = createPose(), b = createPose();
    local.start('eight-clap', 100_000);
    remote.start('eight-clap', 100_180, 100_000);       // arrives 180 ms later with the sender's timestamp
    for (const now of [100_600, 101_234, 102_900, 103_700]) {
      const wa = local.sample(now, a), wb = remote.sample(now, b);
      expect(a).toEqual(b);
      expect(wa).toBeCloseTo(wb, 6);
    }
    expect(local.sample(100_000 + EIGHT_CLAP.duration * 1000 + 1, a)).toBe(0);
    expect(local.active).toBe(false);
  });
  it('ignores finished emotes and clamps future start times', () => {
    const p = new EmotePlayback();
    p.start('wave', 50_000, 10_000);
    expect(p.active).toBe(false);
    p.start('dance-shuffle', 50_000, 10_000);
    expect(p.active).toBe(true);
    expect(p.time(50_000)).toBe(40);
    p.start('wave', 50_000, 90_000);
    expect(p.startMs).toBe(50_000);
  });
  it('cancel fades out then clears; movement cancels', () => {
    const p = new EmotePlayback(), pose = createPose();
    p.start('dance-bounce', 0);
    expect(p.sample(1000, pose)).toBe(1);
    p.cancel(1000);
    expect(p.cancelling).toBe(true);
    const w = p.sample(1100, pose);
    expect(w).toBeGreaterThan(0); expect(w).toBeLessThan(1);
    expect(p.sample(1400, pose)).toBe(0);
    expect(p.active).toBe(false);
    expect(movementCancelsEmote('idle', 0)).toBe(false);
    expect(movementCancelsEmote('walk', 1.4)).toBe(true);
    expect(movementCancelsEmote('idle', 2)).toBe(true);
    expect(movementCancelsEmote('swing', 0)).toBe(true);
  });
});

describe('pose helpers and rig', () => {
  it('squat keeps the feet under the hips', () => {
    const p = setNeutral(createPose());
    squat(p, 0.5);
    // hip drop equals the vertical shortening of thigh + shin
    expect(p.bodyY).toBeCloseTo(-(0.88 - 0.88 * Math.cos(0.5)), 9);
    expect(p.kneeL).toBeCloseTo(-1, 9);
    const q = lerpPose(setNeutral(createPose()), p, 0.5, createPose());
    expect(q.legLX).toBeCloseTo(0.25, 9);
  });
  it('finds the joints of an avatar-shaped group and returns null for anything else', () => {
    const g = createTestAvatarGroup();
    const rig = findRig(g)!;
    expect(rig).not.toBeNull();
    expect(rig.armL.root.position.x).toBeLessThan(0);
    expect(rig.armR.root.position.x).toBeGreaterThan(0);
    expect(rig.legL.end).not.toBeNull();
    expect(rig.armL.end).toBeNull();
    expect(rig.head.position.y).toBeGreaterThan(1.5);
    expect(rig.skull && rig.hair && rig.nose).toBeTruthy();
    expect(findRig(g)).toBe(rig);                       // cached
    expect(findRig(new THREE.Group())).toBeNull();
  });
  it('applyPose blends base channels and restores its own channels at weight 0', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!, p = createPose();
    sampleEmote('wave', 1, p);
    rig.armR.root.rotation.x = 0.2;                      // "base animation" value
    applyPose(rig, p, 0.5);
    expect(rig.armR.root.rotation.x).toBeCloseTo(0.2 + (p.armRX - 0.2) * 0.5, 9);
    expect(rig.head.rotation.z).toBeCloseTo(p.headRZ * 0.5, 9);
    applyPose(rig, p, 1);
    expect(rig.armR.joint.rotation.x).toBeCloseTo(p.elbowR, 9);
    rig.armR.root.rotation.x = 0.2;
    applyPose(rig, p, 0);
    expect(rig.armR.root.rotation.x).toBe(0.2);
    expect(rig.head.rotation.z).toBeCloseTo(0, 12);
    expect(rig.body.rotation.y).toBeCloseTo(0, 12);
    expect(rig.body.position.z).toBeCloseTo(0, 12);
  });
  it('the wave raises the right forearm above the shoulder (forward kinematics)', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!, p = createPose();
    sampleEmote('wave', 1.0, p); applyPose(rig, p, 1);
    g.updateMatrixWorld(true);
    const hand = new THREE.Vector3(0, -0.3, 0).applyMatrix4(rig.armR.joint.matrixWorld);
    expect(hand.y).toBeGreaterThan(1.42 + 0.15);
    expect(hand.x).toBeGreaterThan(0.3);
    // the bow keeps the feet on the ground under the avatar
    sampleEmote('bow', 1.3, p); applyPose(rig, p, 1);
    g.updateMatrixWorld(true);
    const foot = new THREE.Vector3(0, -0.44, 0).applyMatrix4(rig.legL.joint.matrixWorld);
    expect(Math.abs(foot.y)).toBeLessThan(0.02);
    expect(Math.abs(foot.z)).toBeLessThan(0.02);
    const headPos = new THREE.Vector3().setFromMatrixPosition(rig.head.matrixWorld);
    expect(headPos.z).toBeLessThan(-0.3);                 // head forward
    expect(headPos.y).toBeLessThan(1.5);
  });
});
