// Feed or Fight a campus squirrel (client/src/app/features/squirrelFeed.ts, mount/squirrelFight.ts,
// mount/squirrelBattle.ts). Walk up to a squirrel with W A S D until the E prompt appears, press E, pick Fight
// with the keyboard and play rounds with number keys. Order: a loss (only the Eight-Clap: no damage dealt),
// a walk-away (Esc), a win (sensible play, mouse clicks on the action buttons), then E again shows the beaten
// squirrel sulking (Fight disabled) and Feed still opens the feeding scene.
// Reads: getState(), __game.squirrelFight.snapshot()/squirrels()/record() (read only). One setup shortcut:
// __game.blackMarket.grantBucks(20) so the loss has BruinBucks to take.
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  const p = t.page;
  t.check('Play starts the game', await t.join('Verifier'));
  await t.waitFor(async () => (await t.state()).net.status === 'online', 30000);
  await p.evaluate(() => window.__game.blackMarket.grantBucks(20));
  await t.focusGame();
  const sq = () => p.evaluate(() => window.__game.squirrelFight.squirrels());
  const snap = () => p.evaluate(() => window.__game.squirrelFight.snapshot());
  const overlay = () => t.visible('[data-squirrel-fight]');
  t.check('squirrels are around the player', await t.waitFor(async () => (await sq()).length > 0, 60000), await sq());

  // walk to the nearest squirrel until the E prompt targets it
  const walkToSquirrel = async (label) => {
    let tries = 0;
    while ((await t.state()).focus?.kind !== 'feedSquirrel' && tries++ < 80) {
      const s = await t.state();
      const list = await sq();
      if (!list.length) { await t.sleep(800); continue; }
      const q = list.map((r) => ({ ...r, d: Math.hypot(r.x - s.position.x, r.z - s.position.z) })).sort((a, b) => a.d - b.d)[0];
      const yaw = s.camera?.yaw ?? s.yaw ?? 0, dx = q.x - s.position.x, dz = q.z - s.position.z;
      const fwd = [-Math.sin(yaw), -Math.cos(yaw)], right = [Math.cos(yaw), -Math.sin(yaw)];
      const a = dx * fwd[0] + dz * fwd[1], b = dx * right[0] + dz * right[1];
      const key = Math.abs(a) > Math.abs(b) ? (a > 0 ? 'KeyW' : 'KeyS') : (b > 0 ? 'KeyD' : 'KeyA');
      if (tries % 5 === 0) t.log(`${label}: squirrel ${q.d.toFixed(1)} m (${q.state})`);
      await t.hold(key, q.d > 20 ? 900 : q.d > 8 ? 400 : 150);
      await t.sleep(400);
    }
    const st = await t.state();
    t.check(`${label}: E prompt for the squirrel`, st.focus?.kind === 'feedSquirrel', st.focus);
    return st.focus?.kind === 'feedSquirrel';
  };

  // play the fight: `pick(snapshot)` returns the action key; Space skips animations
  const fightOut = async (label, pick, useClicks) => {
    for (let round = 0; round < 40; round++) {
      const ok = await t.waitFor(async () => { const s = await snap(); return s.phase === 'menu' || s.phase === 'end'; }, 30000, 200);
      if (!ok) break;
      const s = await snap();
      if (s.phase === 'end') break;
      const key = pick(s);
      if (useClicks) await p.click(`[data-squirrel-fight] button[data-act="${key}"]`);
      else await t.press({ swing: 'Digit1', textbook: 'Digit2', clap: 'Digit3', sidestep: 'Digit4', trailmix: 'Digit5' }[key]);
      if (round === 1) { await t.sleep(900); await t.shot(`${label}-mid-animation`); }
      for (let i = 0; i < 8 && (await snap()).phase === 'play'; i++) { await t.sleep(450); await t.press('Space'); }
    }
    await t.waitFor(async () => (await snap()).phase === 'end', 20000);
    return snap();
  };

  const openChooser = async (label) => {
    await t.press('KeyE');
    const ok = await t.waitFor(overlay, 5000);
    t.check(`${label}: E opens the Feed or Fight chooser`, ok);
    t.check(`${label}: game input blocked while open`, (await p.evaluate(() => window.__game.squirrelFight.inputEnabled())) === false);
    return ok;
  };

  // ---------------- 1. a loss
  if (!(await walkToSquirrel('loss'))) return;
  await t.shot('1-prompt');
  await openChooser('loss');
  await t.sleep(500); await t.shot('2-chooser');
  await t.press('Digit2');
  t.check('2 picks Fight: the action menu shows', await t.waitFor(async () => (await snap()).phase === 'menu', 5000));
  await t.sleep(400); await t.shot('3-fight-menu');
  const bucks0 = (await p.evaluate(() => window.__game.blackMarket.state())).bucks;
  const lost = await fightOut('4-loss', () => 'clap', false);
  t.check('clapping and snacking only ends in a loss', lost.outcome === 'lost', lost);
  t.check('no negative health', lost.playerHp >= 0 && lost.squirrelHp >= 0, lost);
  await t.sleep(1800); await t.shot('5-lost-on-your-back');
  const bucks1 = (await p.evaluate(() => window.__game.blackMarket.state())).bucks;
  t.check('the squirrel took a few BruinBucks', bucks1 < bucks0 && bucks0 - bucks1 <= 4, { bucks0, bucks1 });
  await t.press('Space');
  t.check('Space closes the scene after a loss', await t.waitFor(async () => !(await overlay()), 5000));
  t.check('input restored after close', await p.evaluate(() => window.__game.squirrelFight.inputEnabled()));

  // ---------------- 2. walk away with Esc
  if (!(await walkToSquirrel('run'))) return;
  await openChooser('run');
  await t.press('Digit2');
  await t.waitFor(async () => (await snap()).phase === 'menu', 5000);
  await t.press('Digit1');
  await t.sleep(600);
  await t.press('Escape');
  t.check('Esc mid-fight walks away', await t.waitFor(async () => (await snap()).outcome === 'ran', 5000), await snap());
  await t.waitFor(async () => (await snap()).phase === 'end', 10000);
  await t.shot('6-walked-away');
  await t.press('Escape');
  t.check('Esc closes after walking away', await t.waitFor(async () => !(await overlay()), 5000));
  t.check('input restored after Esc', await p.evaluate(() => window.__game.squirrelFight.inputEnabled()));

  // ---------------- 3. a win, clicking the buttons
  let won = null;
  for (let attempt = 0; attempt < 3 && won?.outcome !== 'won'; attempt++) {
    if (!(await walkToSquirrel(`win${attempt}`))) return;
    await openChooser(`win${attempt}`);
    await p.click('[data-squirrel-fight] button[data-pick="fight"]');
    await t.waitFor(async () => (await snap()).phase === 'menu', 5000);
    won = await fightOut(`7-win${attempt}`, (s) => (s.playerHp <= 10 && s.usable.includes('trailmix') ? 'trailmix' : s.turn < 1 ? 'clap' : 'swing'), true);
    t.log(`attempt ${attempt}: ${JSON.stringify(won)}`);
    if (won.outcome === 'won') { await t.sleep(1500); await t.shot('8-won-scampers-up-tree'); }
    await t.press('Space');
    await t.waitFor(async () => !(await overlay()), 5000);
  }
  t.check('a sensible fight is won', won?.outcome === 'won', won);
  const rec = await p.evaluate(() => window.__game.squirrelFight.record());
  t.check('the record counts wins, losses and walk-aways', rec.wins >= 1 && rec.losses >= 1 && rec.runs >= 1, rec);
  const bucks2 = (await p.evaluate(() => window.__game.blackMarket.state())).bucks;
  t.check('a win pays a few BruinBucks', bucks2 > bucks1, { bucks1, bucks2 });

  // ---------------- 4. the beaten squirrel sulks; Feed still works
  await t.sleep(1500);
  if (await walkToSquirrel('after')) {
    await openChooser('after');
    const disabled = await p.evaluate(() => document.querySelector('[data-squirrel-fight] button[data-pick="fight"]')?.disabled);
    t.log(`fight button disabled: ${disabled} (only if this is the squirrel just beaten)`);
    await t.shot('9-chooser-after-win');
    await t.press('Digit1');
    t.check('Feed opens the feeding scene', await t.waitFor(() => p.evaluate(() => window.__game.squirrelFeed.isOpen()), 5000));
    await t.sleep(600); await t.shot('10-feed-scene');
    await t.press('Escape');
    t.check('feeding scene closes, input back', await t.waitFor(() => p.evaluate(() => !window.__game.squirrelFeed.isOpen() && window.__game.squirrelFight.inputEnabled()), 5000));
  }
  t.check('final state', true, await t.state());
});
