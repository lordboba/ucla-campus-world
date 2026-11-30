import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BOTTOM_IDS, DEFAULT_APPEARANCE, GLASSES_IDS, HAIR_PALETTE, HAT_IDS, PACK_IDS, SOCIAL_LIMITS, TONE_PALETTE, TOP_IDS, decodeAppearance, encodeAppearance,
  isRewardPiece, type Appearance,
} from '../../../shared/social.ts';
import {
  APPEARANCE_STORAGE_KEY, PIECE_LABELS, appearanceEquals, availableHats, contrastTrim, loadAppearance, luminance, migrateStoredAppearance, pieceWithinBounds,
  planOutfit, randomAppearance, rng32, sanitizeAppearance, saveAppearance, shade, type StorageLike,
} from '../../src/social/appearance.ts';
import { applyAppearance, buildPieceGeometry, disposeOutfitShared, outfitMeshCount, outfitPoolSize, removeAppearance } from '../../src/social/outfit.ts';
import { createTestAvatarGroup, findRig } from '../../src/social/rig.ts';

class MemStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string): string | null { return this.data.get(k) ?? null; }
  setItem(k: string, v: string): void { this.data.set(k, v); }
}

describe('appearance model', () => {
  it('sanitises anything into a valid appearance', () => {
    expect(sanitizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(sanitizeAppearance('x')).toEqual(DEFAULT_APPEARANCE);
    const a = sanitizeAppearance({ body: '#ABC', secondary: 'nope', tone: 99, hair: -1, top: 'cape', bottom: 'shorts', pack: 5, hat: 'cap', glasses: 'round', evil: '<script>' });
    expect(a).toEqual({ ...DEFAULT_APPEARANCE, body: '#aabbcc', bottom: 'shorts', hat: 'cap', glasses: 'round' });
    expect(Object.keys(a).sort()).toEqual(Object.keys(DEFAULT_APPEARANCE).sort());
    expect(decodeAppearance(encodeAppearance(a))).toEqual(a);
  });
  it('drops locked reward pieces only when an unlock check is given', () => {
    const a = { ...DEFAULT_APPEARANCE, hat: 'acc-foam-paw' as const };
    expect(sanitizeAppearance(a).hat).toBe('acc-foam-paw');                       // remote players: shown as sent
    expect(sanitizeAppearance(a, () => false).hat).toBe('none');
    expect(sanitizeAppearance(a, (id) => id === 'acc-foam-paw').hat).toBe('acc-foam-paw');
    expect(availableHats()).toEqual(['none', 'beanie', 'cap', 'visor', 'grad-cap', 'headphones']);
    expect(availableHats((id) => id === 'acc-desk-fort')).toContain('acc-desk-fort');
    expect(HAT_IDS.filter(isRewardPiece)).toHaveLength(7);
  });
  it('has a label for every piece id', () => {
    for (const id of [...TOP_IDS, ...BOTTOM_IDS, ...PACK_IDS, ...HAT_IDS, ...GLASSES_IDS]) expect(PIECE_LABELS[id], id).toBeTruthy();
  });
  it('randomise is deterministic per seed, always valid and never picks locked rewards', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const a = randomAppearance(rng32(seed));
      expect(appearanceEquals(a, randomAppearance(rng32(seed)))).toBe(true);
      expect(sanitizeAppearance(a, () => false)).toEqual(a);
      expect(a.body).not.toBe(a.secondary);
      expect(isRewardPiece(a.hat)).toBe(false);
      expect(encodeAppearance(a).length).toBeLessThanOrEqual(SOCIAL_LIMITS.appearanceMaxLen);
      seen.add(encodeAppearance(a));
    }
    expect(seen.size).toBeGreaterThan(250);
    const withRewards = Array.from({ length: 300 }, (_, i) => randomAppearance(rng32(i + 1), () => true));
    expect(withRewards.some((a) => isRewardPiece(a.hat))).toBe(true);
    expect(randomAppearance(() => 0.999999)).toBeTruthy();
    expect(randomAppearance(() => 0)).toBeTruthy();
  });
});

describe('appearance storage (versioned)', () => {
  it('round-trips through storage', () => {
    const s = new MemStorage();
    const a: Appearance = { ...DEFAULT_APPEARANCE, body: '#e4572e', top: 'hoodie', hat: 'beanie', pack: 'daypack', tone: 3 };
    expect(saveAppearance(a, s)).toBe(true);
    expect(JSON.parse(s.data.get(APPEARANCE_STORAGE_KEY)!)).toEqual({ v: 1, a: encodeAppearance(a) });
    expect(loadAppearance(s)).toEqual(a);
  });
  it('falls back to the default for missing, corrupt or newer-version data and without storage', () => {
    const s = new MemStorage();
    expect(loadAppearance(s)).toEqual(DEFAULT_APPEARANCE);
    for (const raw of ['{', '[]', '"x"', '{"v":1,"a":"garbage"}', '{"v":2,"a":"1.2774ae.ffd100.0.0.0.0.0.0.0"}', '{"v":1}', 'null']) {
      s.setItem(APPEARANCE_STORAGE_KEY, raw);
      expect(loadAppearance(s), raw).toEqual(DEFAULT_APPEARANCE);
    }
    expect(loadAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(saveAppearance(DEFAULT_APPEARANCE, null)).toBe(false);
    const throwing: StorageLike = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
    expect(loadAppearance(throwing)).toEqual(DEFAULT_APPEARANCE);
    expect(saveAppearance(DEFAULT_APPEARANCE, throwing)).toBe(false);
    expect(loadAppearance(s)).not.toBe(DEFAULT_APPEARANCE);                        // always a fresh object
  });
  it('migrates the v0 shape and re-checks unlocks on load', () => {
    expect(migrateStoredAppearance({ color: '#FF0000', accent: '#0f0', hat: 'cap' })).toEqual({ ...DEFAULT_APPEARANCE, body: '#ff0000', secondary: '#00ff00', hat: 'cap' });
    expect(migrateStoredAppearance({})).toBeNull();
    expect(migrateStoredAppearance({ v: 7, a: 'x' })).toBeNull();
    const s = new MemStorage();
    saveAppearance({ ...DEFAULT_APPEARANCE, hat: 'acc-compass-beanie' }, s);
    expect(loadAppearance(s, () => false).hat).toBe('none');
    expect(loadAppearance(s, () => true).hat).toBe('acc-compass-beanie');
  });
});

describe('colour helpers', () => {
  it('shade darkens / lightens and contrastTrim avoids invisible trim', () => {
    expect(shade('#808080', 0.5)).toBe('#404040');
    expect(shade('#000000', 2)).toBe('#ffffff');
    expect(shade('#ff0000', 1)).toBe('#ff0000');
    expect(luminance('#ffffff')).toBeCloseTo(1, 6);
    expect(contrastTrim('#ffd100', '#2774ae')).toBe('#ffd100');
    expect(contrastTrim('#2774ae', '#2774ae')).not.toBe('#2774ae');
    expect(Math.abs(luminance(contrastTrim('#f4f1e8', '#f4f1e8')) - luminance('#f4f1e8'))).toBeGreaterThan(0.1);
  });
});

describe('outfit plan', () => {
  const combos: Appearance[] = [];
  for (const top of TOP_IDS) for (const hat of HAT_IDS) combos.push({ ...DEFAULT_APPEARANCE, top, hat });
  for (const pack of PACK_IDS) for (const glasses of GLASSES_IDS) for (const bottom of BOTTOM_IDS) combos.push({ ...DEFAULT_APPEARANCE, pack, glasses, bottom });
  it('every piece of every combination is well formed and stays near the avatar', () => {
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
  it('each hat, bag, pair of glasses and top adds its own pieces', () => {
    const count = (a: Partial<Appearance>, attach: 'head' | 'body'): number => planOutfit({ ...DEFAULT_APPEARANCE, ...a }).pieces.filter((p) => p.attach === attach).length;
    const base = count({}, 'head');
    for (const hat of HAT_IDS) if (hat !== 'none') expect(count({ hat }, 'head'), hat).toBeGreaterThan(base);
    for (const glasses of GLASSES_IDS) if (glasses !== 'none') expect(count({ glasses }, 'head'), glasses).toBeGreaterThan(base);
    const body = count({}, 'body');
    for (const pack of PACK_IDS) if (pack !== 'none') expect(count({ pack }, 'body'), pack).toBeGreaterThan(body);
    const signatures = new Set(TOP_IDS.map((top) => JSON.stringify(planOutfit({ ...DEFAULT_APPEARANCE, top }))));
    expect(signatures.size).toBe(TOP_IDS.length);
  });
  it('long-sleeve tops recolour the forearms, shorts show the legs, full hats hide the hair', () => {
    expect(planOutfit({ ...DEFAULT_APPEARANCE, top: 'tee' }).armLower).toBeNull();
    expect(planOutfit({ ...DEFAULT_APPEARANCE, top: 'hoodie' }).armLower).toBe(DEFAULT_APPEARANCE.body);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, top: 'varsity' }).armUpper).toBe(DEFAULT_APPEARANCE.secondary);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, bottom: 'shorts', tone: 5 }).legLower).toBe(TONE_PALETTE[5]);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, bottom: 'pants' }).legUpper).toBeNull();
    expect(planOutfit({ ...DEFAULT_APPEARANCE, hat: 'beanie' }).hideHair).toBe(true);
    expect(planOutfit({ ...DEFAULT_APPEARANCE, hat: 'visor' }).hideHair).toBe(false);
    // the box helmet hides glasses
    const boxed = planOutfit({ ...DEFAULT_APPEARANCE, hat: 'acc-cardboard-box', glasses: 'shades' }), plain = planOutfit({ ...DEFAULT_APPEARANCE, hat: 'acc-cardboard-box' });
    expect(boxed.pieces.length).toBe(plain.pieces.length);
  });
});

describe('applyAppearance (three.js scene graph, no WebGL)', () => {
  it('builds at most two merged meshes with one shared material and recolours the avatar', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!;
    const skin = rig.skull!.material, hairMat = rig.hair!.material, pants = rig.legL.upper!.material;
    const a: Appearance = { ...DEFAULT_APPEARANCE, body: '#e4572e', top: 'hoodie', bottom: 'shorts', hat: 'beanie', glasses: 'round', pack: 'daypack', tone: 4, hair: 6 };
    expect(applyAppearance(g, a)).toBe(true);
    expect(outfitMeshCount(g)).toBe(2);
    const head = rig.head.children.find((c) => c.name === 'social:outfit-head') as THREE.Mesh;
    const body = rig.body.children.find((c) => c.name === 'social:outfit-body') as THREE.Mesh;
    expect(head.material).toBe(body.material);
    expect(head.geometry.getAttribute('color').count).toBe(head.geometry.getAttribute('position').count);
    expect(head.geometry.getAttribute('normal')).toBeTruthy();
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
    expect(rig.skull!.material).toBe(skin); expect(rig.hair!.material).toBe(hairMat);
    expect(outfitMeshCount(g)).toBe(0);
    expect(rig.body.children.some((c) => c.name.startsWith('social:'))).toBe(false);
    expect(outfitPoolSize()).toBe(0);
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
  it('merged geometry of every reward hat is non-empty and finite', () => {
    for (const hat of HAT_IDS) {
      const geo = buildPieceGeometry(planOutfit({ ...DEFAULT_APPEARANCE, hat, glasses: 'square', pack: 'roll-top', top: 'vest' }).pieces)!;
      const pos = geo.getAttribute('position');
      expect(pos.count).toBeGreaterThan(100);
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      expect([bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z].every(Number.isFinite)).toBe(true);
      geo.dispose();
    }
    expect(buildPieceGeometry([])).toBeNull();
    disposeOutfitShared();
  });
});
