import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EMOTE_IDS, LOOPING_EMOTES } from '../../../shared/social.ts';
import {
  EIGHT_CLAP, EMOTES, EmotePlayback, FADE_IN_S, clapCloseness, eightClapBeats, emoteWeight, getEmote, movementCancelsEmote, sampleEmote,
} from '../../src/social/emotes.ts';
import { POSE_KEYS, createPose, lerpPose, poseIsFinite, setNeutral, squat } from '../../src/social/pose.ts';
import { applyPose, createTestAvatarGroup, findRig } from '../../src/social/rig.ts';
import { EIGHT_CLAP_BEATS } from '../../src/social/eightClap.ts';

describe('emote catalogue', () => {
  it('matches the protocol ids; every pose is finite, bounded and visibly moves the avatar', () => {
    expect(EMOTES.map((e) => e.id)).toEqual([...EMOTE_IDS]);
    const p = createPose(), n = createPose();
    for (const e of EMOTES) {
      expect(e.loop, e.id).toBe(LOOPING_EMOTES.has(e.id));
      if (e.id === 'eight-clap') expect(e.duration).toBe(EIGHT_CLAP.duration);
      else expect(e.loop ? e.duration === Infinity : e.duration > 1 && e.duration < 6).toBe(true);
      const end = Number.isFinite(e.duration) ? e.duration : 12;
      let max = 0;
      for (let t = 0; t <= end; t += 0.1) {
        sampleEmote(e.id, t, p);
        expect(poseIsFinite(p)).toBe(true);
        for (const k of POSE_KEYS) {
          expect(Math.abs(p[k])).toBeLessThanOrEqual(k === 'bodyY' || k === 'bodyZ' ? 0.9 : Math.PI + 0.01);
          if (t >= 0.3 && t < 2) max = Math.max(max, Math.abs(p[k] - n[k]));
        }
      }
      expect(max, e.id).toBeGreaterThan(0.3);
      expect(poseIsFinite(sampleEmote(e.id, 7 * 86400 + 0.123, p))).toBe(true);     // a week-long loop stays finite
    }
  });
  it('the cheer bends the raised elbows as designed (regression: the assignment was swallowed by a comment)', () => {
    const p = sampleEmote('cheer', 0.5, createPose());
    expect(p.elbowL).toBeCloseTo(0.25, 6); expect(p.elbowR).toBeCloseTo(0.25, 6);
    expect(p.armLX).toBeGreaterThan(2.5); expect(p.armLZ).toBeLessThan(0); expect(p.armRZ).toBeGreaterThan(0);
  });
});

describe('8-clap', () => {
  it('opens with eight chest-height claps and alternates fist pumps during both spell-outs', () => {
    const beats = eightClapBeats();
    expect(beats).toHaveLength(8);
    for (let i = 1; i < 8; i++) expect(beats[i] - beats[i - 1]).toBeCloseTo(EIGHT_CLAP.interval, 9);
    expect(beats[7]).toBeLessThan(EIGHT_CLAP.cheerFrom);
    for (const t of beats) expect(clapCloseness(t)).toBeCloseTo(1, 6);
    for (let i = 0; i < 7; i++) expect(clapCloseness((beats[i] + beats[i + 1]) / 2)).toBeCloseTo(0, 6);
    expect(clapCloseness(EIGHT_CLAP.cheerFrom + 0.3)).toBe(0);
    const p = createPose();
    sampleEmote('eight-clap', beats[3], p);
    const closed = p.armLZ - p.armRZ;
    expect(p.armLZ).toBeCloseTo(-p.armRZ, 9);
    sampleEmote('eight-clap', beats[3] + EIGHT_CLAP.interval / 2, p);
    expect(p.armLZ - p.armRZ).toBeLessThan(closed - 0.5);
    const symbols = EIGHT_CLAP_BEATS.map(beat => beat.kind === 'clap' ? '.' : beat.call);
    expect(symbols.join('')).toBe('........U...C...L...A...UCLAFight!Fight!Fight!');
    for (const beat of EIGHT_CLAP_BEATS) {
      const t = beat.ms / 1000;
      if (beat.kind === 'clap') { expect(clapCloseness(t)).toBeCloseTo(1); continue; }
      sampleEmote('eight-clap', t, p);
      const right = beat.call === 'U' || beat.call === 'L' || beat.call === 'Fight!';
      expect(right ? p.armRX : p.armLX).toBeGreaterThan(2.5);
      expect(right ? p.armLX : p.armRX).toBeLessThan(1.1);
    }
    expect(getEmote('eight-clap').duration * 1000).toBeGreaterThan(EIGHT_CLAP_BEATS.at(-1)!.ms);
  });
});

describe('emote timing / sync', () => {
  it('weight fades in, holds, fades out and is 0 after the end or for a broken clock', () => {
    expect(emoteWeight('wave', 0)).toBe(0);
    expect(emoteWeight('wave', FADE_IN_S / 2)).toBeGreaterThan(0);
    expect(emoteWeight('wave', FADE_IN_S / 2)).toBeLessThan(1);
    expect(emoteWeight('wave', 1)).toBe(1);
    expect(emoteWeight('wave', 2.39)).toBeLessThan(0.1);
    expect(emoteWeight('wave', 2.4)).toBe(0);
    expect(emoteWeight('wave', -1)).toBe(0);
    expect(emoteWeight('wave', NaN)).toBe(0);
    expect(emoteWeight('dance-bounce', 500)).toBe(1);
    expect(emoteWeight('dance-bounce', 500, 500, 0.1)).toBeLessThan(1);
    expect(emoteWeight('dance-bounce', 500, 500, 1)).toBe(0);
    expect(emoteWeight('dance-bounce', 500, 0.05)).toBeLessThan(0.5);           // a late joiner fades in from when they first saw it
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
  it('ignores finished emotes, clamps future start times, cancel fades out then clears; movement cancels', () => {
    const p = new EmotePlayback(), pose = createPose();
    p.start('wave', 50_000, 10_000);
    expect(p.active).toBe(false);
    p.start('dance-shuffle', 50_000, 10_000);
    expect(p.active).toBe(true);
    expect(p.time(50_000)).toBe(40);
    p.start('wave', 50_000, 90_000);
    expect(p.startMs).toBe(50_000);
    expect(p.sample(NaN, pose)).toBe(0);
    expect(poseIsFinite(pose)).toBe(true);
    p.start('dance-bounce', 0);
    expect(p.sample(1000, pose)).toBe(1);
    p.cancel(1000);
    expect(p.cancelling).toBe(true);
    const w = p.sample(1100, pose);
    expect(w).toBeGreaterThan(0); expect(w).toBeLessThan(1);
    expect(p.sample(1400, pose)).toBe(0);
    expect(p.active).toBe(false);
    expect([movementCancelsEmote('idle', 0), movementCancelsEmote('walk', 1.4), movementCancelsEmote('idle', 2), movementCancelsEmote('swing', 0)]).toEqual([false, true, true, true]);
  });
});

describe('pose helpers and rig', () => {
  it('squat keeps the feet under the hips', () => {
    const p = setNeutral(createPose());
    squat(p, 0.5);
    expect(p.bodyY).toBeCloseTo(-(0.88 - 0.88 * Math.cos(0.5)), 9);   // hip drop equals the vertical shortening of thigh + shin
    expect(p.kneeL).toBeCloseTo(-1, 9);
    expect(lerpPose(setNeutral(createPose()), p, 0.5, createPose()).legLX).toBeCloseTo(0.25, 9);
  });
  it('finds the joints of an avatar-shaped group (null for anything else); applyPose blends base channels and restores its own at weight 0', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!, p = createPose();
    expect(rig.armL.root.position.x).toBeLessThan(0);
    expect(rig.armR.root.position.x).toBeGreaterThan(0);
    expect(rig.legL.end).not.toBeNull();
    expect(rig.head.position.y).toBeGreaterThan(1.5);
    expect(findRig(g)).toBe(rig);                       // cached
    expect(findRig(new THREE.Group())).toBeNull();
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
  it('forward kinematics: the wave raises the right hand, the bow keeps the feet planted, clapping hands meet at the centre line', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!, p = createPose();
    const pose = (id: Parameters<typeof sampleEmote>[0], t: number): void => { sampleEmote(id, t, p); applyPose(rig, p, 1); g.updateMatrixWorld(true); };
    pose('wave', 1.0);
    const hand = new THREE.Vector3(0, -0.3, 0).applyMatrix4(rig.armR.joint.matrixWorld);
    expect(hand.y).toBeGreaterThan(1.42 + 0.15);
    expect(hand.x).toBeGreaterThan(0.3);
    pose('bow', 1.3);
    const foot = new THREE.Vector3(0, -0.44, 0).applyMatrix4(rig.legL.joint.matrixWorld);
    expect(Math.abs(foot.y)).toBeLessThan(0.02);
    expect(Math.abs(foot.z)).toBeLessThan(0.02);
    const headPos = new THREE.Vector3().setFromMatrixPosition(rig.head.matrixWorld);
    expect(headPos.z).toBeLessThan(-0.3);
    expect(headPos.y).toBeLessThan(1.5);
    pose('eight-clap', EIGHT_CLAP.first);                 // first beat: hands together without swapping sides, in front of the chest
    const l = rig.armL.joint.localToWorld(new THREE.Vector3(0, -0.3, 0)), r = rig.armR.joint.localToWorld(new THREE.Vector3(0, -0.3, 0));
    expect(Math.abs(l.x - r.x)).toBeLessThan(0.16);
    expect(l.x).toBeLessThan(0.08); expect(r.x).toBeGreaterThan(-0.08);
    expect(l.y).toBeGreaterThan(1.0); expect(l.z).toBeLessThan(-0.1);
  });
});
