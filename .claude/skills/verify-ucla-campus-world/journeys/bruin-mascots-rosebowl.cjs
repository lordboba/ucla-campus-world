// Joe and Josie Bruin at the Rose Bowl: ride the bus there (as bus-travel), then find them on the field by the
// sideline (tour clock shifted with the test hook __game.mascots.setTourForTest('rosebowl')), screenshot, press E.
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  t.check('joined', await t.join('Verifier'));
  await t.waitFor(async () => (await t.state()).net.status === 'online', 30000);
  await t.sleep(1500); await t.focusGame();
  const stop = await t.page.evaluate(() => window.__game.busStops().find((s) => s.routes.length));
  await t.press('KeyM'); await t.waitFor(() => t.visible('#fullmap'), 10000);
  await t.mapTeleport(stop.pos[0], stop.pos[1]);
  t.check('at a bus stop', await t.waitFor(async () => (await t.state()).focus?.kind === 'busStop', 15000), (await t.state()).focus);
  await t.press('KeyE');
  t.check('destination picker', await t.waitFor(() => t.visible('#bus-picker'), 10000));
  await t.page.keyboard.type('Rose Bowl'); await t.sleep(500); await t.press('Enter');
  t.check('rode to the Rose Bowl', await t.waitFor(async () => { const s = await t.state(); return s.zone === 'rosebowl' && !s.bus.riding; }, 120000), (await t.state()).bus);
  await t.page.evaluate(() => window.__game.game.sky.setTestOverride({ timeMs: Date.parse('2026-12-01T14:30:00-08:00'), snap: true }));
  await t.page.evaluate(() => window.__game.mascots.setTourForTest('rosebowl', 30));
  await t.sleep(1000);
  const m = () => t.page.evaluate(() => window.__game.mascots.state());
  let ms = await m();
  t.check('both are at the Rose Bowl stop', ms.every((q) => q.zone === 'rosebowl' && q.stop === 'rosebowl'), ms);
  const plan = await t.page.evaluate(() => window.__game.mascots.plan());
  const s0 = plan.stops.rosebowl, fx = -Math.sin(s0.yaw), fz = -Math.cos(s0.yaw);
  t.log('rose bowl stop ' + JSON.stringify(s0));
  await t.press('KeyM'); await t.waitFor(() => t.visible('#fullmap'), 10000);
  await t.sleep(800); await t.shot('0-map-rosebowl');
  // a map Shift+click on the field snaps to the stadium's viewpoint at the south gate (it is a named building), so the
  // last leg onto the field is the teleport shortcut (not player proof of reaching the field; the bus ride above is)
  await t.press('Escape');
  await t.page.evaluate(([x, z]) => window.__game.teleport(x, z), [s0.x - fx * 7, s0.z - fz * 7]);
  await t.sleep(2500);
  await t.focusGame();
  t.check('drawn and dressed', await t.waitFor(async () => (await m()).every((q) => q.visible && q.dressed), 40000), await m());
  ms = await m();
  const st = await t.state();
  t.log('player ' + JSON.stringify(st.position) + ' mascots ' + JSON.stringify(ms));
  for (const q of ms) t.check(`${q.name} on the field level (same height as the player on the field)`, Math.abs(q.y - st.position.y) < 1.0, { y: q.y, player: st.position.y });
  await t.sleep(2000); await t.shot('1-rosebowl-in-context');
  let tries = 0;
  while ((await t.state()).focus?.kind !== 'mascot' && tries++ < 30) {
    const s = await t.state(), q = (await m()).sort((a, b) => a.dist - b.dist)[0];
    const yaw = s.camera?.yaw ?? s.yaw ?? 0, dx = q.x - s.position.x, dz = q.z - s.position.z;
    const a = dx * -Math.sin(yaw) + dz * -Math.cos(yaw), b = dx * Math.cos(yaw) + dz * -Math.sin(yaw);
    const key = Math.abs(a) > Math.abs(b) ? (a > 0 ? 'KeyW' : 'KeyS') : (b > 0 ? 'KeyD' : 'KeyA');
    await t.hold(key, q.dist > 5 ? 300 : 120); await t.sleep(700);
  }
  t.check('E focuses a mascot on the field', (await t.state()).focus?.kind === 'mascot', (await t.state()).focus);
  await t.shot('2-rosebowl-close');
  await t.press('KeyE'); await t.sleep(800);
  t.check('E: wave', (await m()).some((q) => q.act === 'wave'), await m());
  await t.shot('3-rosebowl-wave');
});
