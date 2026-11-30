// Dev harness: real Game + Campus + InteriorSystem + registerGameplay, with window.__game / __int / __gp for Playwright.
import { Game } from '../../src/core/game.ts';
import { Campus } from '../../src/data/campus.ts';
import { registerGameplay, type Gameplay } from '../../src/game/index.ts';
import { registerInteriors } from '../../src/interior/index.ts';
import { loadClassrooms } from '../../src/world/loader.ts';

const game = new Game(document.getElementById('game') as HTMLCanvasElement);
const w = window as unknown as Record<string, unknown>;
const q = new URLSearchParams(location.search);
w.__game = { game, ready: game.ready, getState: () => game.getState(), start: (n = 'Tester', c = '#2774ae') => game.start(n, c) };
w.__gpReady = (async (): Promise<Gameplay> => {
  await game.ready;
  const campus = new Campus(game.zoneData('ucla')!, await loadClassrooms());
  const interiors = q.get('noint') ? null : registerInteriors(game, campus);
  // ?round=<ms>&inter=<ms> shorten the OFFLINE Class Rush timers for the walkthrough
  const num = (k: string): number | undefined => (q.get(k) ? Number(q.get(k)) : undefined);
  const gp = registerGameplay(game, campus, { interiors, rush: { roundMs: num('round'), intermissionMs: num('inter') } });
  w.__int = interiors; w.__campus = campus; w.__gp = gp;
  return gp;
})();
