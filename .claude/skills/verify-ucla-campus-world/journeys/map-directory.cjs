// Feature: M map + directory search -> waypoint, map teleport (features/map-directory.md).
const { journey } = require('../lib/harness.cjs');
const QUERY = process.env.QUERY || 'Powell Library';
journey(async (t) => {
  t.check('joined', await t.join('Verifier'));
  await t.sleep(1500); await t.focusGame();
  await t.press('KeyM');
  t.check('M opens the full map with the directory', await t.waitFor(() => t.visible('#fullmap') .then(async (v) => v && await t.visible('#dir-search')), 10000));
  await t.page.fill('#dir-search', QUERY); await t.sleep(600);
  const first = await t.page.evaluate(() => { const b = document.querySelector('#dir-list .gp-dir-item.building'); return b && { id: b.dataset.id, text: b.innerText.replace(/\n/g, ' | ') }; });
  t.check(`directory lists a building for "${QUERY}"`, !!first && first.text.includes(QUERY), first);
  await t.shot('1-directory-search');
  await t.page.click('#dir-list .gp-dir-item.building');
  const wpOk = await t.waitFor(async () => (await t.state()).waypoint?.buildingId === first.id, 5000);
  t.check('picking it sets a waypoint on that building', wpOk, (await t.state()).waypoint);
  t.check('waypoint shows in the map (Clear waypoint enabled) and the guide bar', await t.visible('#map-clear') && await t.visible('.gp-guide'));
  await t.shot('2-waypoint-set');
  const wp = (await t.state()).waypoint, before = (await t.state()).position;
  await t.mapTeleport(wp.x, wp.z);
  // a Shift+click near a named building lands at that building's viewpoint (facing it), not on the waypoint itself
  const moved = async () => { const p = (await t.state()).position; return Math.hypot(p.x - before.x, p.z - before.z); };
  t.check('Shift+click on the map teleports (moved > 50 m) and closes the map', await t.waitFor(async () => !(await t.visible('#fullmap')) && await moved() > 50, 15000), { before, after: (await t.state()).position, wp });
  t.check('arrived next to the building', await t.waitFor(async () => (await t.state()).nearBuilding === QUERY, 10000), (await t.state()).nearBuilding);
  await t.sleep(1500);
  await t.shot('3-after-teleport');
});
