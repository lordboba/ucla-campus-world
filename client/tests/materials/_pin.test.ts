import { test } from 'vitest';
import { cellHash, CellSalt } from '../../src/materials/interiorMath.ts';
test('pin', () => { console.log('PINS', JSON.stringify([cellHash(1, 2, 3, 4), cellHash(5, 0, 40000, CellSalt.Lit), cellHash(0, 7, 65535, CellSalt.Depth)])); });
