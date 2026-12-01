import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_APPEARANCE, HAIR_PALETTE, SOCIAL_LIMITS, TONE_PALETTE, BOTTOM_IDS, GLASSES_IDS, HAT_IDS, PACK_IDS, TOP_IDS, decodeAppearance, encodeAppearance, isRewardPiece, type Appearance } from '../../../shared/social.ts';
import {
  APPEARANCE_STORAGE_KEY, appearanceEquals, availableHats, contrastTrim, loadAppearance, luminance, migrateStoredAppearance, pieceWithinBounds,
  planOutfit, randomAppearance, rng32, sanitizeAppearance, saveAppearance, shade, type StorageLike,
} from '../../src/social/appearance.ts';
import { applyAppearance, disposeOutfitShared, outfitMeshCount, outfitPoolSize, removeAppearance } from '../../src/social/outfit.ts';
import { createTestAvatarGroup, findRig } from '../../src/social/rig.ts';

class MemStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string): string | null { return this.data.get(k) ?? null; }
  setItem(k: string, v: string): void { this.data.set(k, v); }
}

describe('appearance model', () => {
  it('sanitises anything into a valid appearance and drops locked reward pieces only when an unlock check is given', () => {
    for (const junk of [null, 'x', 42, [], { tone: Infinity, hair: NaN }]) expect(sanitizeAppearance(junk)).toEqual(DEFAULT_APPEARANCE);
    const a = sanitizeAppearance({ body: '#ABC', secondary: 'nope', tone: 99, hair: -1, top: 'cape', bottom: 'shorts', pack: 5, hat: 'cap', glasses: 'round', evil: '<script>' });
    expect(a).toEqual({ ...DEFAULT_APPEARANCE, body: '#aabbcc', bottom: 'shorts', hat: 'cap', glasses: 'round' });
    expect(decodeAppearance(encodeAppearance(a))).toEqual(a);
    const paw = { ...DEFAULT_APPEARANCE, hat: 'acc-foam-paw' as const };
    expect(sanitizeAppearance(paw).hat).toBe('acc-foam-paw');                     // remote players: shown as sent
    expect(sanitizeAppearance(paw, () => false).hat).toBe('none');
    expect(sanitizeAppearance(paw, (id) => id === 'acc-foam-paw').hat).toBe('acc-foam-paw');
    expect(availableHats().some(isRewardPiece)).toBe(false);
    expect(availableHats((id) => id === 'acc-desk-fort')).toContain('acc-desk-fort');
  });
  it('randomise is deterministic per seed, always valid and never picks locked rewards', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const a = randomAppearance(rng32(seed));
      expect(appearanceEquals(a, randomAppearance(rng32(seed)))).toBe(true);
      expect(sanitizeAppearance(a, () => false)).toEqual(a);
      expect(a.body).not.toBe(a.secondary);
      expect(encodeAppearance(a).length).toBeLessThanOrEqual(SOCIAL_LIMITS.appearanceMaxLen);
      seen.add(encodeAppearance(a));
    }
    expect(seen.size).toBeGreaterThan(250);
    expect(Array.from({ length: 300 }, (_, i) => randomAppearance(rng32(i + 1), () => true)).some((a) => isRewardPiece(a.hat))).toBe(true);
    for (const r of [() => 0.999999, () => 0]) expect(sanitizeAppearance(randomAppearance(r))).toEqual(randomAppearance(r));   // rng edge values stay in range
  });
});

describe('appearance storage (versioned)', () => {
  it('round-trips, migrates the v0 shape and re-checks unlocks on load', () => {
    const s = new MemStorage();
    const a: Appearance = { ...DEFAULT_APPEARANCE, body: '#e4572e', top: 'hoodie', hat: 'beanie', pack: 'daypack', tone: 3 };
    expect(saveAppearance(a, s)).toBe(true);
    expect(JSON.parse(s.data.get(APPEARANCE_STORAGE_KEY)!)).toEqual({ v: 1, a: encodeAppearance(a) });
    expect(loadAppearance(s)).toEqual(a);
    expect(migrateStoredAppearance({ color: '#FF0000', accent: '#0f0', hat: 'cap' })).toEqual({ ...DEFAULT_APPEARANCE, body: '#ff0000', secondary: '#00ff00', hat: 'cap' });
    expect(migrateStoredAppearance({})).toBeNull();
    expect(migrateStoredAppearance({ v: 7, a: 'x' })).toBeNull();
    saveAppearance({ ...DEFAULT_APPEARANCE, hat: 'acc-compass-beanie' }, s);
    expect(loadAppearance(s, () => false).hat).toBe('none');
    expect(loadAppearance(s, () => true).hat).toBe('acc-compass-beanie');
  });
  it('falls back to a fresh default for missing, corrupt or newer-version data and without / with throwing storage', () => {
    const s = new MemStorage();
    expect(loadAppearance(s)).toEqual(DEFAULT_APPEARANCE);
    for (const raw of ['{', '[]', '"x"', '{"v":1,"a":"garbage"}', '{"v":2,"a":"1.ff0000.00ff00.1.2.1.0.1.2.1"}', '{"v":1}', 'null']) {
      s.setItem(APPEARANCE_STORAGE_KEY, raw);
      expect(loadAppearance(s), raw).toEqual(DEFAULT_APPEARANCE);
    }
    expect(loadAppearance(s)).not.toBe(DEFAULT_APPEARANCE);
    expect(loadAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(saveAppearance(DEFAULT_APPEARANCE, null)).toBe(false);
    const throwing: StorageLike = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
    expect(loadAppearance(throwing)).toEqual(DEFAULT_APPEARANCE);
    expect(saveAppearance(DEFAULT_APPEARANCE, throwing)).toBe(false);
  });
});

describe('colour helpers', () => {
  it('shade darkens / lightens and contrastTrim avoids invisible trim', () => {
    expect([shade('#808080', 0.5), shade('#000000', 2), shade('#ff0000', 1)]).toEqual(['#404040', '#ffffff', '#ff0000']);
    expect(luminance('#ffffff')).toBeCloseTo(1, 6);
    expect(contrastTrim('#ffd100', '#2774ae')).toBe('#ffd100');
    expect(contrastTrim('#2774ae', '#2774ae')).not.toBe('#2774ae');
    expect(Math.abs(luminance(contrastTrim('#f4f1e8', '#f4f1e8')) - luminance('#f4f1e8'))).toBeGreaterThan(0.1);
  });
});

describe('outfit plan', () => {
  it('every piece of every combination is well formed and stays near the avatar', () => {
    const combos: Appearance[] = [];
    for (const top of TOP_IDS) for (const hat of HAT_IDS) combos.push({ ...DEFAULT_APPEARANCE, top, hat });
    for (const pack of PACK_IDS) for (const glasses of GLASSES_IDS) for (const bottom of BOTTOM_IDS) combos.push({ ...DEFAULT_APPEARANCE, pack, glasses, bottom });
    for (const a of combos) {
      const plan = planOutfit(a);
      for (const p of plan.pieces) {
        expect(pieceWithinBounds(p), `${encodeAppearance(a)} ${JSON.stringify(p)}`).toBe(true);
        expect(p.color).toMatch(/^#[0-9a-f]{6}$/);
        expect([...p.pos, ...p.scale, ...(p.rot ?? [])].every(Number.isFinite)).toBe(true);
      }
      expect(plan.pieces.length).toBeLessThanOrEqual(40);
      expect(plan.tone).toBe(TONE_PALETTE[a.tone]); expect(plan.hair).toBe(HAIR_PALETTE[a.hair]);
    }
  });
  it('long-sleeve tops recolour the forearms, shorts show the legs, full hats hide the hair, the box hides glasses', () => {
    expect(planOutfit({ ...DEFAULT_APPEARANCE, top: 'tee' }).armLower).toBeNull();
    expect(planOutfit({ ...DEFAULT_APPEARANCE, top: 'hoodie' }).armLower).toBe(DEFAULT_APPEARANCE.body);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, top: 'varsity' }).armUpper).toBe(DEFAULT_APPEARANCE.secondary);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, bottom: 'shorts', tone: 5 }).legLower).toBe(TONE_PALETTE[5]);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, bottom: 'pants' }).legUpper).toBeNull();
    expect(planOutfit({ ...DEFAULT_APPEARANCE, hat: 'beanie' }).hideHair).toBe(true);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, hat: 'visor' }).hideHair).toBe(false);
    const bare = planOutfit(DEFAULT_APPEARANCE).pieces.length;
    for (const hat of HAT_IDS) if (hat !== 'none') expect(planOutfit({ ...DEFAULT_APPEARANCE, hat }).pieces.length, hat).toBeGreaterThan(bare);   // no hat renders as nothing
    const boxed = planOutfit({ ...DEFAULT_APPEARANCE, hat: 'acc-cardboard-box', glasses: 'shades' }), plain = planOutfit({ ...DEFAULT_APPEARANCE, hat: 'acc-cardboard-box' });
    expect(boxed.pieces.length).toBe(plain.pieces.length);
  });
});

describe('applyAppearance (three.js scene graph, no WebGL)', () => {
  it('builds at most two merged meshes with one shared material, recolours the avatar and restores everything on removal', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!;
    (rig.torso.material as THREE.MeshBasicMaterial).color.set('#123456');
    const skin = rig.skull!.material, hairMat = rig.hair!.material, pants = rig.legL.upper!.material;
    const a: Appearance = { ...DEFAULT_APPEARANCE, body: '#e4572e', top: 'hoodie', bottom: 'shorts', hat: 'beanie', glasses: 'round', pack: 'daypack', tone: 4, hair: 6 };
    expect(applyAppearance(g, a)).toBe(true);
    expect(outfitMeshCount(g)).toBe(2);
    const head = rig.head.children.find((c) => c.name === 'social:outfit-head') as THREE.Mesh;
    const body = rig.body.children.find((c) => c.name === 'social:outfit-body') as THREE.Mesh;
    expect(head.material).toBe(body.material);
    expect(head.geometry.getAttribute('color').count).toBe(head.geometry.getAttribute('position').count);
    expect((rig.torso.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('e4572e');
    expect(rig.skull!.material).not.toBe(skin);
    expect((rig.skull!.material as THREE.MeshLambertMaterial).color.getHexString()).toBe(TONE_PALETTE[4].slice(1));
    expect((rig.hair!.material as THREE.MeshLambertMaterial).color.getHexString()).toBe(HAIR_PALETTE[6].slice(1));
    expect(rig.hair!.visible).toBe(false);
    expect(rig.armL.lower!.material).toBe(rig.armR.lower!.material);              // pooled
    expect(rig.legL.lower!.material).toBe(rig.skull!.material);                   // shorts: bare legs share the tone material
    expect(findRig(g)).toBe(rig);                                                 // added meshes do not confuse the rig scan
    // re-apply with a different look, then remove: everything is restored and the pool is empty
    expect(applyAppearance(g, { ...DEFAULT_APPEARANCE })).toBe(true);
    expect(rig.hair!.visible).toBe(true);
    expect(rig.legL.upper!.material).toBe(pants);
    expect(outfitMeshCount(g)).toBe(1);                                           // tee collar only
    removeAppearance(g);
    expect((rig.torso.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('123456');
    expect(rig.skull!.material).toBe(skin); expect(rig.hair!.material).toBe(hairMat);
    expect(outfitMeshCount(g)).toBe(0);
    expect(rig.body.children.some((c) => c.name.startsWith('social:'))).toBe(false);
    expect(outfitPoolSize()).toBe(0);
    removeAppearance(g);                                                          // twice is fine
  });
  it('is idempotent, shares pooled materials between avatars and refuses non-avatars', () => {
    const a = createTestAvatarGroup(), b = createTestAvatarGroup();
    const look: Appearance = { ...DEFAULT_APPEARANCE, top: 'varsity', tone: 2 };
    applyAppearance(a, look);
    const mesh = findRig(a)!.body.children.find((c) => c.name === 'social:outfit-body');
    applyAppearance(a, { ...look });
    expect(findRig(a)!.body.children.find((c) => c.name === 'social:outfit-body')).toBe(mesh);   // unchanged: not rebuilt
    applyAppearance(b, look);
    expect(findRig(a)!.armL.upper!.material).toBe(findRig(b)!.armL.upper!.material);
    const size = outfitPoolSize();
    removeAppearance(a);
    expect(outfitPoolSize()).toBe(size);                                          // still used by b
    removeAppearance(b);
    expect(outfitPoolSize()).toBe(0);
    expect(applyAppearance(new THREE.Group(), look)).toBe(false);
    disposeOutfitShared();
  });
});
