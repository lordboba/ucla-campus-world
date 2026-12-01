// Feature: bus stop -> E -> destination picker -> ride to the Rose Bowl and back (features/bus-travel.md).
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  t.check('joined', await t.join('Verifier'));
  await t.sleep(1500); await t.focusGame();
  // read where the nearest served stop is (observation), then go there through the map
  const stop = await t.page.evaluate(() => window.__game.busStops().find((s) => s.routes.length));
  t.log(`nearest served stop: ${stop.name} at ${stop.pos}`);
  await t.press('KeyM'); await t.waitFor(() => t.visible('#fullmap'), 10000);
  await t.mapTeleport(stop.pos[0], stop.pos[1]);
  t.check('standing at the stop with the "Take the bus" prompt', await t.waitFor(async () => (await t.state()).focus?.kind === 'busStop', 15000), (await t.state()).focus);
  await t.sleep(800); await t.shot('1-at-stop');
  await t.press('KeyE');
  t.check('E opens the destination picker', await t.waitFor(() => t.visible('#bus-picker'), 10000));
  await t.page.keyboard.type('Rose Bowl'); await t.sleep(500);
  t.check('typing filters to the Rose Bowl row', await t.page.evaluate(() => document.querySelector('#bus-list')?.innerText.includes('Rose Bowl')));
  await t.shot('2-picker');
  await t.press('Enter');
  t.check('rode to the Rose Bowl zone', await t.waitFor(async () => { const s = await t.state(); return s.zone === 'rosebowl' && !s.bus.riding; }, 120000), (await t.state()).bus);
  await t.sleep(2500);
  const s = await t.state();
  const ground = await t.page.evaluate(([x, z]) => window.__game.groundAt(x, z), [s.position.x, s.position.z]);
  t.check('landed on the ground at the Rose Bowl', Math.abs(s.position.y - ground) < 0.6, { y: s.position.y, ground });
  t.check('HUD location says Rose Bowl', /Rose Bowl/.test(await t.page.textContent('#hud-info')));
  await t.shot('3-rose-bowl');
  // ride back from the shuttle stop the bus dropped us at
  await t.focusGame();
  let f = (await t.state()).focus;
  t.check('shuttle stop prompt focused on arrival', f?.kind === 'busStop', f);
  await t.press('KeyE');
  if (await t.waitFor(() => t.visible('#bus-picker'), 8000)) { await t.page.keyboard.type('UCLA'); await t.sleep(400); await t.press('Enter'); }
  t.check('rode back to UCLA', await t.waitFor(async () => { const x = await t.state(); return x.zone === 'ucla' && !x.bus.riding; }, 120000), (await t.state()).bus);
  await t.sleep(1500); await t.shot('4-back-at-ucla');
});
