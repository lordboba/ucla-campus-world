import { describe, expect, it } from 'vitest';
import type { Building } from '../../shared/types.ts';
import { sharesSpace } from '../src/net/remotePlayers.ts';
import { buildingViewpoint, filterBuildings } from '../src/ui/fullmap.ts';
import { sanitizeName } from '../src/ui/startScreen.ts';
import { EventBus } from '../src/core/events.ts';
import { InteractionSystem, type Interactable } from '../src/player/interaction.ts';
import type { GameEvents } from '../src/core/events.ts';
import { busStopYaw } from '../src/world/props.ts';

const b = (id: string, name?: string, code?: string): Building => ({
  id, name, code, kind: 'university', footprint: [[0, 0], [1, 0], [1, 1]], height: 10, levels: 3, centroid: [0, 0], entrances: [[0, 0]],
});

describe('visibility rule', () => {
  it('requires same zone and same interior', () => {
    expect(sharesSpace({ zone: 'ucla', interior: null }, { zone: 'ucla', interior: null })).toBe(true);
    expect(sharesSpace({ zone: 'ucla', interior: null }, { zone: 'rosebowl', interior: null })).toBe(false);
    expect(sharesSpace({ zone: 'ucla', interior: 'way/1' }, { zone: 'ucla', interior: null })).toBe(false);
    expect(sharesSpace({ zone: 'ucla', interior: 'way/1' }, { zone: 'ucla', interior: 'way/1' })).toBe(true);
    expect(sharesSpace({ zone: 'ucla', interior: 'way/1' }, { zone: 'ucla', interior: 'way/2' })).toBe(false);
  });
});

describe('building search', () => {
  const list = [b('1', 'Royce Hall', 'ROYCE'), b('2', 'Boelter Hall', 'BOELTER'), b('3'), b('4', undefined, 'MS'), b('5', 'Powell Library')];
  it('lists only named/coded buildings, sorted', () => {
    expect(filterBuildings(list, '').map((x) => x.id)).toEqual(['2', '4', '5', '1']);
  });
  it('matches every word, case-insensitively, on name or code', () => {
    expect(filterBuildings(list, 'hall').map((x) => x.id)).toEqual(['2', '1']);
    expect(filterBuildings(list, 'HALL roy').map((x) => x.id)).toEqual(['1']);
    expect(filterBuildings(list, 'ms').map((x) => x.id)).toEqual(['4']);
    expect(filterBuildings(list, 'zzz')).toEqual([]);
  });
});

describe('player name', () => {
  it('trims, strips markup characters and limits length', () => {
    expect(sanitizeName('  Joe   Bruin ')).toBe('Joe Bruin');
    expect(sanitizeName('<b>x</b>')).toBe('bx/b');
    expect(sanitizeName('a'.repeat(50))).toHaveLength(20);
    expect(sanitizeName('   ')).toMatch(/^Bruin\d{3}$/);
  });
});

describe('InteractionSystem', () => {
  const mk = (id: string, x: number, z: number, owner = 's', radius = 3): Interactable => ({ id, kind: 'entrance', x, z, radius, prompt: id, owner });
  it('focuses the nearest in reach, emits focus changes once, and triggers', () => {
    const bus = new EventBus<GameEvents>();
    const sys = new InteractionSystem(bus);
    const focus: (string | null)[] = [];
    bus.on('interact:focus', ({ target }) => focus.push(target?.id ?? null));
    sys.add(mk('a', 0, 0)); sys.add(mk('b', 4, 0)); sys.add(mk('far', 100, 100));
    sys.update(50, 50); expect(sys.focus).toBeNull();
    sys.update(1, 0); sys.update(1.2, 0); expect(sys.focus!.id).toBe('a');
    sys.update(3, 0); expect(sys.focus!.id).toBe('b');
    sys.update(-7.9, 0.5); expect(sys.focus).toBeNull(); // crosses a grid cell border, out of reach
    sys.update(-2.9, 0); expect(sys.focus!.id).toBe('a'); // in reach from a neighbouring cell
    expect(focus).toEqual(['a', 'b', null, 'a']);
    let got = '';
    bus.on('interact', (ev) => { got = ev.target.id; ev.handled = true; });
    expect(sys.trigger()).toBe(true); expect(got).toBe('a');
    sys.removeByOwner('s');
    expect(sys.count).toBe(0); expect(sys.focus).toBeNull(); expect(sys.trigger()).toBe(false);
  });
  it('reports unhandled triggers and survives throwing listeners', () => {
    const bus = new EventBus<GameEvents>();
    const sys = new InteractionSystem(bus);
    sys.add(mk('a', 0, 0)); sys.update(0, 0);
    bus.on('interact', () => { throw new Error('boom'); });
    const err = console.error; console.error = () => {};
    expect(sys.trigger()).toBe(false);
    console.error = err;
  });
});

describe('busStopYaw', () => {
  it('faces the nearest street and prefers streets over service lanes', () => {
    const street = { id: 'r', kind: 'tertiary', width: 7, points: [[-50, 10], [50, 10]] as [number, number][] };
    const lane = { id: 's', kind: 'service', width: 4, points: [[-50, -6], [50, -6]] as [number, number][] };
    expect(busStopYaw([0, 0], [street])).toBeCloseTo(0);            // +z (south) towards the street
    expect(busStopYaw([0, 0], [street, lane])).toBeCloseTo(0);      // lane is nearer but penalised
    expect(Math.abs(busStopYaw([0, 0], [lane]))).toBeCloseTo(Math.PI);
    expect(busStopYaw([0, 0], [])).toBe(0);
  });
});

describe('map teleport viewpoint', () => {
  const base = { kind: 'yes', levels: 3, height: 10, holes: [] } as unknown as Building;
  it('stands 10 m out from the main entrance, facing it', () => {
    const b = { ...base, id: 'p', centroid: [168.3, -66.9], entrances: [[168.2, -100.7]], footprint: [] } as unknown as Building;
    const v = (buildingViewpoint)(b);
    expect(v.face).toEqual({ x: 168.2, z: -100.7 });
    expect(Math.hypot(v.x - 168.2, v.z + 100.7)).toBeCloseTo(10);
    expect(v.z).toBeLessThan(-100.7); // north of the north door
  });
  it('falls back to the south side when there is no entrance', () => {
    const b = { ...base, id: 'q', centroid: [0, 0], entrances: [], footprint: [[-5, -5], [5, -5], [5, 5], [-5, 5]] } as unknown as Building;
    expect(buildingViewpoint(b)).toEqual({ x: 0, z: 15, face: { x: 0, z: 0 } });
  });
});
