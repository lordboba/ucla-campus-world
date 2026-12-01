// Feature: walk up to a door, E to enter, E at the exit to leave (features/enter-building.md).
// Gets to the building through the map (M, directory, Shift+click), then walks to the door on W.
const { journey } = require('../lib/harness.cjs');
const QUERY = process.env.QUERY || 'Powell Library';
journey(async (t) => {
  t.check('joined', await t.join('Verifier'));
  await t.sleep(1500); await t.focusGame();
  await t.press('KeyM'); await t.waitFor(() => t.visible('#dir-search'), 10000);
  await t.page.fill('#dir-search', QUERY); await t.sleep(600);
  const id = await t.page.evaluate(() => document.querySelector('#dir-list .gp-dir-item.building')?.dataset.id);
  await t.page.click('#dir-list .gp-dir-item.building');
  await t.waitFor(async () => (await t.state()).waypoint?.buildingId === id, 5000);
  const wp = (await t.state()).waypoint;
  await t.mapTeleport(wp.x, wp.z);
  t.check(`reached ${QUERY}`, await t.waitFor(async () => (await t.state()).nearBuilding === QUERY, 15000), (await t.state()).nearBuilding);
  await t.sleep(1500); await t.focusGame();
  // the teleport faces the building: walk forward until the door prompt is focused
  let s = await t.state();
  for (let i = 0; i < 15 && s.focus?.kind !== 'entrance'; i++) { await t.hold('KeyW', 500); await t.sleep(350); s = await t.state(); }
  t.check('door prompt "Enter ..." is focused', s.focus?.kind === 'entrance' && /^Enter /.test(s.focus.prompt), s.focus);
  t.check('door prompt is on screen', await t.visible('#prompt'));
  await t.shot('1-at-door');
  await t.press('KeyE');
  t.check('E enters the building', await t.waitFor(async () => (await t.state()).interior === id, 30000), (await t.state()).interior);
  await t.sleep(2000);
  s = await t.state();
  t.check('interior scene loaded, HUD says the building', s.scene === `interior:${id}` && (await t.page.textContent('#hud-info')).includes(QUERY), { scene: s.scene });
  await t.shot('2-inside');
  // leave the way a player does: the exit prompt is focused right after entering
  for (let i = 0; i < 6 && s.focus?.kind !== 'int:exit'; i++) { await t.hold('KeyS', 300); await t.sleep(300); s = await t.state(); }
  t.check('exit prompt is focused', s.focus?.kind === 'int:exit', s.focus);
  await t.press('KeyE');
  t.check('E at the exit leaves the building', await t.waitFor(async () => (await t.state()).interior === null, 30000));
  await t.sleep(1500);
  const p = (await t.state()).position;
  t.check('back outside near the building', (await t.state()).nearBuilding === QUERY || Math.hypot(p.x - wp.x, p.z - wp.z) < 60, { p, near: (await t.state()).nearBuilding });
  await t.shot('3-outside');
});
