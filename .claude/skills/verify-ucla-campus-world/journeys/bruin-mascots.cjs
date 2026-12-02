// Joe Bruin and Josie Bruin (client/src/life/mascots.ts, app/features/mascots.ts): find them at Bruin Plaza, walk up
// (greeting bubble), press E three times (wave, high five, 8-clap), screenshot them close up and in context.
// The tour clock is shifted with the test hook __game.mascots.setTourForTest('bear') so they are at the statue now
// (otherwise they may be anywhere on their ~33 min tour). Getting there is the map teleport + W A S D.
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  t.check('Play starts the game', await t.join('Verifier'));
  await t.waitFor(async () => (await t.state()).net.status === 'online', 30000);
  await t.page.evaluate(() => window.__game.game.sky.setTestOverride({ timeMs: Date.parse('2026-12-01T14:30:00-08:00'), snap: true }));
  t.check('the tour is planned from the world data', await t.waitFor(() => t.page.evaluate(() => !!window.__game.mascots?.plan()), 60000));
  await t.page.evaluate(() => window.__game.mascots.setTourForTest('bear', 20));
  await t.sleep(500);
  const m = () => t.page.evaluate(() => window.__game.mascots.state());
  let ms = await m();
  t.log('mascots ' + JSON.stringify(ms));
  t.check('both at the Bruin Bear stop', ms.every((q) => q.stop === 'bear' && q.zone === 'ucla'), ms);
  const plan = await t.page.evaluate(() => window.__game.mascots.plan());
  const stop = plan.stops.bear;
  // stand 4 m in front of them (they face along their yaw: -sin, -cos)
  const fx = -Math.sin(stop.yaw), fz = -Math.cos(stop.yaw);
  await t.press('KeyM'); await t.waitFor(() => t.visible('#fullmap'), 10000);
  await t.sleep(800); await t.shot('0-map-markers');
  await t.mapTeleport(stop.x + fx * 9, stop.z + fz * 9);
  await t.sleep(2500);
  if (await t.visible('#fullmap')) await t.press('Escape');
  await t.focusGame();
  t.check('models loaded and dressed, visible', await t.waitFor(async () => (await m()).every((q) => q.visible && q.dressed), 30000), await m());
  ms = await m();
  t.log('after teleport ' + JSON.stringify(ms) + ' player ' + JSON.stringify((await t.state()).position));
  for (const q of ms) {
    const g = await t.page.evaluate(([x, z]) => window.__game.groundAt(x, z), [q.x, q.z]);
    t.check(`${q.name} stands on the ground`, Math.abs(q.y - g) < 0.3, { y: q.y, ground: g });
  }
  await t.sleep(1500); await t.shot('1-in-context');
  // walk up to them with W A S D until E focuses one
  const near = async () => Math.min(...(await m()).map((q) => q.dist));
  let tries = 0; const heard = new Set();
  while ((await t.state()).focus?.kind !== 'mascot' && tries++ < 30) {
    for (const b of await t.page.evaluate(() => window.__game.mascots.bubbles())) { if (!heard.size) await t.shot('2a-greeting'); heard.add(b); }
    const s = await t.state(), q = (await m()).sort((a, b) => a.dist - b.dist)[0];
    t.log(`dist ${q.dist} player ${s.position.x.toFixed(1)},${s.position.z.toFixed(1)} yaw ${s.yaw}`);
    // camera-relative W A S D (camera yaw 0 looks north, -z): pick the key whose direction points at the mascot
    const yaw = s.camera?.yaw ?? s.yaw ?? 0, dx = q.x - s.position.x, dz = q.z - s.position.z;
    const fwd = [-Math.sin(yaw), -Math.cos(yaw)], right = [Math.cos(yaw), -Math.sin(yaw)];
    const a = dx * fwd[0] + dz * fwd[1], b = dx * right[0] + dz * right[1];
    const key = Math.abs(a) > Math.abs(b) ? (a > 0 ? 'KeyW' : 'KeyS') : (b > 0 ? 'KeyD' : 'KeyA');
    await t.hold(key, q.dist > 5 ? 300 : 120); await t.sleep(700);
  }
  t.log('near ' + await near());
  t.check('walking up shows a greeting bubble', heard.size > 0);
  t.log('heard ' + JSON.stringify([...heard]));
  const st = await t.state();
  t.check('E prompt focuses a mascot', st.focus?.kind === 'mascot', st.focus);
  await t.shot('2-greeting-close-up');
  const acts = [];
  for (const [i, want] of [['3', 'wave'], ['4', 'high-five'], ['5', 'eight-clap']]) {
    const f = (await t.state()).focus;
    t.log('prompt ' + JSON.stringify(f));
    await t.press('KeyE');
    await t.sleep(700);
    const q = await m();
    acts.push(q.map((x) => x.act));
    t.check(`E #${i - 2} plays ${want}`, q.some((x) => x.act === want), q.map((x) => [x.id, x.act]));
    await t.shot(`${i}-${want}`);
    await t.sleep(want === 'eight-clap' ? 3000 : 2200);
    if (want === 'eight-clap') { await t.shot('5b-eight-clap-later'); await t.sleep(9000); }
  }
  t.check('final state', true, await t.state());
});
