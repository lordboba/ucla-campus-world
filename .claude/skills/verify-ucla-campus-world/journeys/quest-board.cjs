// Feature: J quest board -> start a quest -> tracker chip -> drop it (features/quest-board.md).
const { journey } = require('../lib/harness.cjs');
journey(async (t) => {
  t.check('joined', await t.join('Verifier'));
  await t.sleep(1500); await t.focusGame();
  const qs = () => t.page.evaluate(() => window.__game.quests.state());
  t.check('free roam: no quest tracker before opening the board', !(await t.visible('.qs-tracker')));
  await t.press('KeyJ');
  t.check('J opens the quest board', await t.waitFor(async () => (await qs()).view === 'board' && await t.visible('.qs-panel'), 15000), (await qs()).view);
  await t.sleep(800); await t.shot('1-board');
  await t.page.click('.qs-panel [data-fk="card-first-day"]');
  t.check('Start on "First Day Schedule" starts it', await t.waitFor(async () => !!(await qs()).solo, 15000), await qs());
  if ((await qs()).view) await t.press('KeyJ');
  await t.waitFor(async () => !(await qs()).view, 5000);
  t.check('tracker chip shows the running quest', await t.waitFor(() => t.visible('.qs-tracker'), 10000));
  t.check('the quest set a waypoint', !!(await t.state()).waypoint, (await t.state()).waypoint);
  await t.sleep(800); await t.shot('2-tracker');
  t.log('state ' + JSON.stringify(await qs()).slice(0, 400));
  // drop: reopen the board and use the running quest's Drop button
  await t.press('KeyJ'); await t.waitFor(async () => (await qs()).view, 10000);
  const drop = await t.page.evaluate(() => [...document.querySelectorAll('.qs-panel button')].filter((b) => b.offsetParent && /^(Drop|Abandon|Quit)/i.test(b.textContent.trim())).map((b) => b.dataset.fk || b.textContent.trim())[0]);
  t.check('board offers Drop for the running quest', !!drop, drop);
  if (drop) await t.page.click(`.qs-panel button[data-fk="${drop}"]`).catch(() => t.page.click(`.qs-panel button:has-text("Drop")`));
  t.check('dropping clears the quest', await t.waitFor(async () => !(await qs()).solo, 10000), await qs());
  await t.sleep(600); await t.shot('3-dropped');
});
