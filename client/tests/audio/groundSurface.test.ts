// What the game feeds the audio layer: surface underfoot from map data, ambience room from the scene id.
import { describe, expect, it } from 'vitest';
import { GroundSurfaceIndex, indoorKindOf } from '../../src/audio/groundSurface.ts';

const zone = {
  paths: [
    { id: 'p1', kind: 'footway', width: 3, points: [[0, 0], [40, 0]] as [number, number][] },
    { id: 'p2', kind: 'steps', width: 4, points: [[40, 0], [60, 0]] as [number, number][] },
  ],
  roads: [{ id: 'r1', kind: 'residential', width: 8, points: [[-50, 30], [50, 30]] as [number, number][] }],
  areas: [
    { id: 'a1', kind: 'grass' as const, ring: [[-20, -30], [70, -30], [70, 10], [-20, 10]] as [number, number][] },
    { id: 'a2', kind: 'plaza' as const, ring: [[100, 100], [120, 100], [120, 120], [100, 120]] as [number, number][] },
  ],
};

describe('GroundSurfaceIndex', () => {
  const idx = new GroundSurfaceIndex(zone, 'concrete');
  it('steps beat paths, paths beat the lawn they cross, areas beat the default', () => {
    expect(idx.at(50, 0.5)).toBe('brick');
    expect(idx.at(20, 1)).toBe('concrete');     // footway across the lawn
    expect(idx.at(20, -15)).toBe('grass');      // lawn beside it
    expect(idx.at(0, 31)).toBe('concrete');     // road
    expect(idx.at(110, 110)).toBe('concrete');  // plaza
    expect(new GroundSurfaceIndex(zone, 'grass').at(300, 300)).toBe('grass'); // nothing mapped: zone default
    expect(idx.at(NaN, 0)).toBe('concrete');
  });
});

describe('indoorKindOf', () => {
  it('maps the game\'s scene ids onto ambience rooms', () => {
    expect(indoorKindOf('exterior:ucla', true)).toBeNull();
    expect(indoorKindOf('interior:way/1', false)).toBe('corridor');
    expect(indoorKindOf('room:BOELTER-3400', false)).toBe('classroom');
    expect(indoorKindOf('room:BOELTER-3420', false)).toBe('lab3420');
    expect(indoorKindOf('dorm:rieber-hall', false, 'bedroom')).toBe('dorm');
    expect(indoorKindOf('dorm:rieber-hall', false, 'dining')).toBe('dining');
    expect(indoorKindOf('tunnels:ucla', false)).toBe('tunnel');
    expect(indoorKindOf('ride:bus', true)).toBe('bus');
  });
});
