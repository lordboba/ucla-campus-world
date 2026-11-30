// Dev harness: real Game + Campus + InteriorSystem, with window.__game / window.__int for Playwright.
import { Game } from '../../src/core/game.ts';
import { Campus, isEnterable } from '../../src/data/campus.ts';
import { registerInteriors, type InteriorSystem } from '../../src/interior/index.ts';
import { loadClassrooms } from '../../src/world/loader.ts';

const game = new Game(document.getElementById('game') as HTMLCanvasElement);
const w = window as unknown as Record<string, unknown>;
w.__game = { game, ready: game.ready, getState: () => game.getState(), start: (n = 'Tester', c = '#2774ae') => game.start(n, c) };
w.__intReady = (async (): Promise<InteriorSystem> => {
  await game.ready;
  const campus = new Campus(game.zoneData('ucla')!, await loadClassrooms());
  const interiors = registerInteriors(game, campus);
  w.__int = interiors; w.__campus = campus; w.__isEnterable = isEnterable;
  return interiors;
})();
