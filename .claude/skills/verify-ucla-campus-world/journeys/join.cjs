// Feature: start screen -> join (features/start-and-join.md). Proves boot, the Play path, multiplayer online, a HUD.
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  await t.page.evaluate(() => window.__game.ready);
  t.check('start screen: name field and Play button', await t.visible('#player-name') && await t.visible('#play'));
  await t.shot('1-start-screen');
  t.check('Play starts the game', await t.join('Verifier'), await t.state().catch(() => null));
  t.check('connected to the server (net online)', await t.waitFor(async () => (await t.state()).net.status === 'online', 30000), (await t.state()).net);
  const s = await t.state();
  t.check('spawned in the UCLA zone with buildings loaded', s.zone === 'ucla' && s.counts.buildings > 1000, { zone: s.zone, buildings: s.counts.buildings });
  t.check('HUD location line and Menu button are visible', await t.visible('#hud-info') && await t.visible('#menu-toggle'));
  await t.sleep(2500);
  await t.shot('2-in-game');
});
