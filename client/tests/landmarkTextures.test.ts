import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  KIT_TILE, ROMANESQUE_ROLES, ROMANESQUE_SLUGS, readRomanesqueOptions, repeatFor, roleFor, romanesqueOverride, sizeCap, slugOfUrl,
  type RomanesqueManifest,
} from '../src/world/landmarkTextures.ts';

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../public/textures/romanesque/manifest.json', import.meta.url)), 'utf8')) as
  RomanesqueManifest & { textures: Record<string, { composite?: { glbTileMetres: [number, number]; repeat: [number, number] } }> };
const landmark = (slug: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../src/world/landmarks/${slug}.json`, import.meta.url)), 'utf8')) as { url: string };
const on = readRomanesqueOptions('', false);

describe('romanesque texture override', () => {
  it('applies to Royce Hall and Powell Library and to nothing else', () => {
    expect([...ROMANESQUE_SLUGS].sort()).toEqual(['powell_library', 'royce_hall']);
    for (const slug of ['royce_hall', 'powell_library']) expect(roleFor(slug, 'ucla_brick', on)?.role).toBe('brick_wall');
    for (const slug of ['haines_hall', 'kaplan_hall', 'gen/bunche_hall', 'royce_hall_annex', '']) {
      for (const name of Object.keys(ROMANESQUE_ROLES)) expect(roleFor(slug, name, on)).toBeNull();
    }
  });

  it('returns no override function (and fetches nothing) for other landmark URLs', () => {
    expect(slugOfUrl(landmark('royce_hall').url)).toBe('royce_hall');
    expect(slugOfUrl(landmark('powell_library').url)).toBe('powell_library');
    expect(slugOfUrl('models/gen/far/royce_hall_x.glb?v=2')).toBe('royce_hall_x');
    for (const slug of ['haines_hall', 'kaplan_hall']) expect(romanesqueOverride(landmark(slug).url, on)).toBeNull();
    expect(romanesqueOverride('models/gen/way_123.glb', on)).toBeNull();
    expect(romanesqueOverride(landmark('royce_hall').url, readRomanesqueOptions('?romanesque=0', false))).toBeNull();
  });

  it('maps kit materials to manifest roles; unlisted materials keep their own textures', () => {
    expect(Object.fromEntries(Object.entries(ROMANESQUE_ROLES).map(([k, v]) => [k, v.role]))).toEqual({
      ucla_brick: 'brick_wall', ucla_banded: 'banded', ucla_tower: 'tower', ucla_stone: 'stone_band',
    });
    for (const [name, spec] of Object.entries(ROMANESQUE_ROLES)) {
      const t = manifest.textures[spec.role];
      expect(t, spec.role).toBeDefined();
      expect(Object.keys(t.files).sort()).toEqual(['albedo', 'normal', 'orm']);
      expect(KIT_TILE[name], name).toBeDefined();
    }
    for (const name of ['ucla_roof', 'ucla_ornament', 'ucla_glass', 'ucla_door', 'ucla_paving', 'ucla_hedge', 'ucla_flatroof', 'ucla_dark', 'ucla_metal', 'ucla_lamp', 'toString', '']) {
      expect(roleFor('royce_hall', name, on)).toBeNull();
    }
  });

  it('lays textures at their physical size and keeps the banded courses locked to the geometry', () => {
    const rep = (name: string) => repeatFor(name, ROMANESQUE_ROLES[name], manifest.textures[ROMANESQUE_ROLES[name].role].tileMetres);
    expect(rep('ucla_brick')[0]).toBeCloseTo(2 / 3); expect(rep('ucla_brick')[1]).toBeCloseTo(1 / 3);
    expect(rep('ucla_stone')).toEqual([2 / 3, 2 / 3]);
    expect(repeatFor('ucla_stone', { role: 'x', normalScale: 1, tileMetres: [4, 4] }, [3, 3])).toEqual([0.5, 0.5]);
    for (const name of ['ucla_banded', 'ucla_tower']) {
      const c = manifest.textures[ROMANESQUE_ROLES[name].role].composite!;
      expect(c.glbTileMetres).toEqual([...KIT_TILE[name]]);          // the composite was built for this kit tile
      expect(rep(name)[1]).toBe(1);                                   // V untouched: stone courses stay on the modelled ones
      expect(rep(name)[0]).toBeCloseTo(c.repeat[0], 5);
    }
  });

  it('reads the URL flag and the phone default', () => {
    expect(readRomanesqueOptions('', false).mode).toBe('full');
    expect(readRomanesqueOptions('', true).mode).toBe('off');
    expect(readRomanesqueOptions('', false, true).mode).toBe('1k');
    expect(readRomanesqueOptions('', true, true).mode).toBe('off');
    expect([sizeCap('albedo', 'full'), sizeCap('normal', 'full'), sizeCap('orm', 'full'), sizeCap('albedo', '1k')]).toEqual([2048, 2048, 1024, 1024]);
    expect(readRomanesqueOptions('?romanesque=0', false).mode).toBe('off');
    expect(readRomanesqueOptions('?romanesque=off', false).mode).toBe('off');
    expect(readRomanesqueOptions('?romanesque=1k', true).mode).toBe('1k');
    expect(readRomanesqueOptions('?romanesque=1', true).mode).toBe('full');
    const o = readRomanesqueOptions('?romanesqueSkip=ucla_tower,%20ucla_stone', false);
    expect(roleFor('powell_library', 'ucla_tower', o)).toBeNull();
    expect(roleFor('powell_library', 'ucla_stone', o)).toBeNull();
    expect(roleFor('powell_library', 'ucla_brick', o)?.role).toBe('brick_wall');
  });
});
