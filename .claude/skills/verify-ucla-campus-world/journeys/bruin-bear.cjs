// Bruin Bear landmark: the model loads at Bruin Plaza, stands on the ground, renders without console errors.
// Spawn is a few metres from the statue (it is in view at spawn); the player walks up to it and round it (W A S D only).
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  await t.page.evaluate(() => window.__game.ready);
  t.check('Play starts the game', await t.join('Verifier'));
  await t.waitFor(async () => (await t.state()).net.status === 'online', 30000);
  // the sky runs on the server's Los Angeles clock: the screenshot override lights the statue (a clear afternoon)
  await t.page.evaluate(() => window.__game.game.sky.setTestOverride({ timeMs: Date.parse('2026-12-01T14:30:00-08:00'), snap: true }));
  await t.sleep(4000);
  await t.shot('1-spawn');
  // read-only: find the bear model in the scene graph
  const findBear = () => t.page.evaluate(() => {
    let hit = null;
    const root = window.__game.game.scenes.current?.scene;
    root?.traverse?.((o) => {
      if (!hit && /bruin_bear_building/.test(o.name) && o.isMesh) {
        o.updateWorldMatrix(true, false);
        const b = new o.geometry.boundingBox.constructor().setFromObject(o);
        hit = { name: o.name, min: b.min.toArray().map((v) => +v.toFixed(2)), max: b.max.toArray().map((v) => +v.toFixed(2)),
          normalMap: !!(Array.isArray(o.material) ? o.material : [o.material]).find((m) => m.normalMap && m.name === 'ucla_bronze'),
          normalChannel: (Array.isArray(o.material) ? o.material : [o.material]).find((m) => m.name === 'ucla_bronze')?.normalMap?.channel };
      }
    });
    return hit;
  });
  const ok = await t.waitFor(async () => !!(await findBear()), 30000);
  const bear = await findBear();
  t.check('bear model is in the scene', ok, bear);
  t.check('bronze has the fur normal map on UV channel 2', !!bear?.normalMap && bear?.normalChannel === 2, bear);
  if (bear) {
    const cx = (bear.min[0] + bear.max[0]) / 2, cz = (bear.min[2] + bear.max[2]) / 2;
    const g = await t.page.evaluate(([x, z]) => window.__game.groundAt?.(x, z), [cx, cz]);
    t.check('plinth base at or below the ground (no float)', g == null || bear.min[1] <= g + 0.05, { ground: g, minY: bear.min[1] });
  }
  await t.focusGame();
  await t.hold('KeyW', 500);
  await t.sleep(1500);
  await t.shot('2-approach');
  for (let i = 0; i < 4; i++) {
    await t.hold('KeyA', 900);
    await t.sleep(1500);
    await t.shot(`3-around-${i}`);
  }
  t.check('final state', true, await t.state());
});
