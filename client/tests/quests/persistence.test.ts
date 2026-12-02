import { describe, expect, it } from 'vitest';
import { COSMETIC_REWARDS, currentObjective } from '../../../shared/quests.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { wardrobeModel } from '../../src/quests/models.ts';
import { photoLadder, photoUrl } from '../../src/quests/photoModel.ts';
import { defaultSave, loadSave, memoryStore, parseSave, QUEST_SAVE_KEY, QUEST_SAVE_VERSION, safeLocalStorage, writeSave } from '../../src/quests/storage.ts';
import type { KeyValueStore } from '../../src/quests/storage.ts';
import { makeRig, playSolo } from './helpers.ts';

const data = makeFixtureQuestData();

describe('persistence and versioning', () => {
  it('writes a versioned save under one key and restores a running untimed quest, waypoint included', () => {
    const rig = makeRig(data);
    expect(rig.manager.start('landmark-tour', 12).ok).toBe(true);
    rig.advance(1000);
    const running = rig.manager.getState().solo!;
    expect(running.deadline).toBeUndefined();
    expect(Object.keys(rig.store.dump())).toEqual([QUEST_SAVE_KEY]);
    expect(JSON.parse(rig.store.dump()[QUEST_SAVE_KEY]!).v).toBe(QUEST_SAVE_VERSION);

    const again = makeRig(data, {}, rig.store);
    const s = again.manager.getState();
    expect(s.saveStatus).toBe('ok');
    expect(s.solo).toEqual(running);
    expect(again.host.toasts).toEqual([]);                             // resuming never nags
    expect(again.host.lastWaypoint).not.toBeNull();
  });

  // regression (fun review r1): quest timers kept running while the game was closed and survived a reload
  it('a run that was on a clock is back to "available" after a reload (free roam is the default)', () => {
    const rig = makeRig(data);
    rig.manager.start('first-day', 12);                                 // every class has a bell
    rig.advance(1000);
    expect(currentObjective(rig.manager.getState().solo!)!.timeLimitMs).toBeDefined();
    const again = makeRig(data, {}, rig.store);
    expect(again.manager.getState().solo).toBeNull();
    expect(again.host.toasts).toEqual([]);
    expect(again.manager.start('first-day', 12).ok).toBe(true);         // and can be started afresh
  });

  it('keeps cosmetics, equipped items and best times across reloads', () => {
    const rig = makeRig(data);
    rig.manager.start('swing-trials', 2);
    playSolo(rig, 400);
    rig.manager.equip('line-gold-thread');
    rig.manager.setTrackerMinimized(true);
    const again = makeRig(data, {}, rig.store);
    const s = again.manager.getState();
    expect(s.rewards).toEqual(expect.arrayContaining(['line-gold-thread', 'trail-slipstream']));
    expect(s.equipped).toEqual({ 'line-color': 'line-gold-thread' });
    expect(s.records['swing-trials']).toMatchObject({ completions: 1, bestMedal: 'gold' });
    expect(s.trackerMinimized).toBe(true);
    expect(again.host.cosmetics).toEqual([{ 'line-color': 'line-gold-thread' }]); // re-applied on boot
  });

  it('a run whose clock ran out while the game was closed is dropped silently', () => {
    const rig = makeRig(data);
    rig.manager.start('finals-delivery', 1);
    const deadline = rig.manager.getState().solo!.deadline!;
    const again = makeRig(data, { now: () => deadline + 60_000 }, rig.store);
    expect(again.manager.getState().solo).toBeNull();
    expect(again.host.calls).toBe(0);
    expect(JSON.parse(rig.store.dump()[QUEST_SAVE_KEY]!).active).toBeNull();
  });

  it('other versions and shapes reset safely, salvaging known cosmetics only', () => {
    expect(parseSave(null)).toEqual({ save: defaultSave(), status: 'empty' });
    expect(parseSave('nope').status).toBe('reset');
    expect(parseSave([1, 2]).status).toBe('reset');
    const future = parseSave({ v: QUEST_SAVE_VERSION + 1, rewards: ['title-punctual', 'made-up', 7], active: { questId: 'first-day' }, equipped: { title: 'title-punctual' } });
    expect(future.status).toBe('reset');
    expect(future.save).toEqual({ ...defaultSave(), rewards: ['title-punctual'] });
    const legacy = parseSave({ unlocked: ['acc-foam-paw', 'acc-foam-paw'], best: { 'first-day': 1000 } });
    expect(legacy.save.rewards).toEqual(['acc-foam-paw']);
    expect(legacy.save.records).toEqual({});
  });

  it('a current-version save is sanitised field by field', () => {
    const { save, status } = parseSave({
      v: QUEST_SAVE_VERSION,
      rewards: ['title-punctual', 'line-gold-thread', 'ability-double-jump', 'title-punctual'],
      equipped: { title: 'title-punctual', trail: 'trail-slipstream', 'line-color': 'title-punctual', accessory: 42, bogus: 'x' },
      records: { 'first-day': { completions: 2.7, bestMs: -5, bestScore: 400, bestMedal: 'platinum' }, 'not-a-quest': { completions: 1 }, 'photo-hunt': 'x' },
      active: { questId: 'first-day', status: 'active', objectives: 'broken' },
      rushOptIn: 'yes', trackerMinimized: true,
    });
    expect(status).toBe('ok');
    expect(save.rewards).toEqual(['title-punctual', 'line-gold-thread']);
    expect(save.equipped).toEqual({ title: 'title-punctual' });   // not owned / wrong slot / wrong type are dropped
    expect(save.records).toEqual({ 'first-day': { completions: 2, bestScore: 400 } });
    expect(save.active).toBeNull();
    expect(save.rushOptIn).toBe(false);
    expect(save.trackerMinimized).toBe(true);
  });

  it('corrupt JSON, throwing storage and missing storage never break the manager', () => {
    expect(loadSave(memoryStore({ [QUEST_SAVE_KEY]: '{not json' })).status).toBe('reset');
    const hostile: KeyValueStore = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(loadSave(hostile).status).toBe('empty');
    expect(writeSave(hostile, defaultSave())).toBe(false);
    expect(writeSave(null, defaultSave())).toBe(false);
    for (const store of [hostile, null]) {
      const rig = makeRig(data, { store });
      expect(rig.manager.start('photo-hunt', 1).ok).toBe(true);
      playSolo(rig);
      expect(rig.manager.getState().rewards).toContain('title-sharp-eye');
    }
    expect(safeLocalStorage()).toBeNull(); // node: no localStorage, and no throw
    const corrupt = makeRig(data, {}, memoryStore({ [QUEST_SAVE_KEY]: '[[[' }));
    expect(corrupt.manager.getState().saveStatus).toBe('reset');
    expect(corrupt.manager.getState().rewards).toEqual([]);
  });

  it('a custom storage key keeps two profiles apart', () => {
    const store = memoryStore();
    const a = makeRig(data, { storageKey: 'a' }, store);
    a.manager.grantReward('acc-foam-paw');
    const b = makeRig(data, { storageKey: 'b' }, store);
    expect(b.manager.getState().rewards).toEqual([]);
    expect(Object.keys(store.dump()).sort()).toEqual(['a']);
  });
});

describe('reward wardrobe (cosmetics only)', () => {
  it('only owned cosmetics can be equipped, one per slot, and unequipping works', () => {
    const rig = makeRig(data);
    expect(rig.manager.equip('title-punctual')).toBe(false);
    expect(rig.manager.equip('no-such-thing')).toBe(false);
    expect(rig.manager.grantReward('title-punctual')).toBe(true);
    expect(rig.manager.grantReward('title-punctual')).toBe(false);
    expect(rig.manager.grantReward('ability-fly')).toBe(false);
    rig.manager.grantReward('title-sharp-eye');
    rig.manager.grantReward('trail-slipstream');
    expect(rig.manager.equip('title-punctual')).toBe(true);
    expect(rig.manager.equip('title-sharp-eye')).toBe(true);
    expect(rig.manager.equip('trail-slipstream')).toBe(true);
    expect(rig.manager.getState().equipped).toEqual({ title: 'title-sharp-eye', trail: 'trail-slipstream' });
    expect(rig.manager.equippedRewards().trail?.color).toBe('#8bb8e8');
    const calls = rig.host.cosmetics.length;
    expect(rig.manager.equip('trail-slipstream')).toBe(true); // already on: no host call
    expect(rig.host.cosmetics.length).toBe(calls);
    rig.manager.unequip('title');
    rig.manager.unequip('accessory'); // nothing there: no-op
    expect(rig.manager.getState().equipped).toEqual({ trail: 'trail-slipstream' });
    expect(rig.host.cosmetics[rig.host.cosmetics.length - 1]).toEqual({ trail: 'trail-slipstream' });
    expect(rig.host.rewards.map((r) => [r.reward.id, r.fresh])).toEqual([['title-punctual', true], ['title-punctual', false], ['title-sharp-eye', true], ['trail-slipstream', true]]);
  });

  it('the wardrobe model lists every cosmetic once, owned first, with the equipped one marked', () => {
    const rig = makeRig(data);
    rig.manager.grantReward('title-tour-guide');
    rig.manager.equip('title-tour-guide');
    const w = wardrobeModel(rig.manager.getState());
    expect(w.total).toBe(COSMETIC_REWARDS.length);
    expect(w.owned).toBe(1);
    expect(w.sections.map((x) => x.slot)).toEqual(['title', 'trail', 'line-color', 'accessory', 'stamp-page']);
    expect(w.sections.flatMap((x) => x.items).map((i) => i.id).sort()).toEqual(COSMETIC_REWARDS.map((r) => r.id).sort());
    const titles = w.sections[0]!;
    expect(titles.items[0]).toMatchObject({ id: 'title-tour-guide', owned: true, equipped: true });
    expect(titles.equippedName).toBe('Backwards Walker');
    expect(titles.items.slice(1).every((i) => !i.owned && !i.equipped)).toBe(true);
    expect(w.sections[1]!.equippedName).toBe('None');
    // colours are validated hex or null
    for (const i of w.sections.flatMap((x) => x.items)) expect(i.color === null || /^#[0-9a-f]{6}$/i.test(i.color)).toBe(true);
  });

  it('stamp-book effects from other modules go through the same wardrobe', () => {
    const rig = makeRig(data);
    rig.manager.applyExternalEffects([{ t: 'toast', text: 'New stamp - Tunnels 1/7', tone: 'good' }, { t: 'reward', rewardId: 'title-wanderer' }]);
    expect(rig.manager.getState().rewards).toEqual(['title-wanderer']);
    expect(rig.host.toasts).toEqual([{ text: 'New stamp - Tunnels 1/7', opts: { tone: 'good' } }]);
    expect(rig.manager.getState().lastResult).toBeNull();
  });
});

describe('photo hunt hint ladder', () => {
  it('starts with the photo only: no waypoint, three locked rungs, nothing leaked', () => {
    const rig = makeRig(data);
    rig.manager.start('photo-hunt', 21);
    const inst = rig.manager.getState().solo!;
    const obj = currentObjective(inst)!;
    if (obj.kind !== 'photo-identify') throw new Error('expected a photo hunt');
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    const ladder = rig.manager.photo()!;
    expect(ladder.photo).toBe(obj.photo);
    expect(ladder.rungs.map((r) => [r.level, r.unlocked, r.text])).toEqual([['area', false, null], ['building', false, null], ['floor', false, null]]);
    expect(ladder.rungs.map((r) => r.unlocksInMs)).toEqual([45_000, 120_000, 210_000]);
    expect(ladder).toMatchObject({ unlocked: 0, worth: 300, masteryStillPossible: true });
    expect(rig.host.photos[rig.host.photos.length - 1]).toMatchObject({ photo: obj.photo, unlocked: 0 });
    // the only place the room could leak is the photo's file name (a data-file property); the hints say nothing yet
    expect(JSON.stringify(ladder.rungs)).not.toContain(obj.classroomId);
  });

  it('hints unlock by time and reveal the waypoint only from the building rung on, never the room', () => {
    const rig = makeRig(data);
    rig.manager.start('photo-hunt', 21);
    const obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'photo-identify') throw new Error('expected a photo hunt');
    rig.advance(46_000); rig.manager.update(null);
    let ladder = rig.manager.photo()!;
    expect(ladder.unlocked).toBe(1);
    expect(ladder.rungs[0]!.text).toMatch(/somewhere in/);
    expect(ladder.next?.level).toBe('building');
    expect(ladder.next?.unlocksInMs).toBe(74_000);
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    rig.advance(75_000); rig.manager.update(null);
    let wp = rig.host.lastWaypoint!;
    expect(wp.buildingId).toBe(obj.buildingId);
    expect(wp.classroomId).toBeUndefined();
    expect(wp.room).toBeUndefined();
    expect(wp.floor).toBeUndefined();
    expect(obj.classroomId.endsWith(wp.label)).toBe(false);
    expect(wp.label).not.toMatch(/\d{3,}/);                  // "Boelter Hall", not "Boelter Hall 3400"
    rig.advance(90_000); rig.manager.update(null);
    wp = rig.host.lastWaypoint!;
    expect(wp.floor).toBe(obj.place.floor);
    expect(wp.classroomId).toBeUndefined();
    ladder = rig.manager.photo()!;
    expect(ladder).toMatchObject({ unlocked: 3, next: null, worth: 75, masteryStillPossible: false });
    expect(rig.manager.requestHint()).toBe(false);
  });

  it('the Hint button unlocks exactly one rung per press and costs the no-hint cosmetic', () => {
    const rig = makeRig(data);
    rig.manager.start('photo-hunt', 21);
    const obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'photo-identify') throw new Error('expected a photo hunt');
    rig.advance(2000);
    const startedAt = rig.manager.getState().solo!.startedAt;
    expect(rig.manager.requestHint()).toBe(true);
    expect(rig.manager.photo()!.unlocked).toBe(1);
    expect(rig.manager.requestHint()).toBe(true);
    expect(rig.manager.photo()!.unlocked).toBe(2);
    expect(rig.host.lastWaypoint?.buildingId).toBe(obj.buildingId);
    expect(rig.manager.getState().solo!.startedAt).toBe(startedAt);   // the run clock is untouched
    expect(rig.host.photos.map((p) => p?.unlocked)).toEqual([0, 1, 2]);
    rig.advance(1000);
    rig.manager.feed({ t: 'entered-room', classroomId: 'ROYCE-0000' });
    expect(rig.host.toasts[rig.host.toasts.length - 1]!.text).toMatch(/keep looking/);
    rig.manager.feed({ t: 'entered-room', classroomId: obj.classroomId });
    const s = rig.manager.getState();
    expect(s.lastResult).toMatchObject({ questId: 'photo-hunt', mastery: false, score: 150, ms: 3000 });
    expect(s.rewards).toEqual(['title-sharp-eye']);
    expect(rig.host.photos[rig.host.photos.length - 1]).toBeNull();
  });

  it('ladder helpers are inert for other quests and photo paths are validated', () => {
    const rig = makeRig(data);
    expect(photoLadder(null, 0)).toBeNull();
    rig.manager.start('first-day', 1);
    expect(rig.manager.photo()).toBeNull();
    expect(rig.manager.requestHint()).toBe(false);
    expect(photoUrl('photos/BOELTER-3400-1.webp', './')).toBe('./photos/BOELTER-3400-1.webp');
    for (const bad of ['javascript:alert(1)', '../secret.png', '/etc/passwd.png', 'photos/a b.webp', 'photos/x.webp" onerror="1', 'https://evil.example/x.webp', '']) expect(photoUrl(bad)).toBeNull();
  });
});
