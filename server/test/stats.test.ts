// Play statistics (src/stats): the tracker's visits and online series, the report, the SQLite store and /stats.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hub } from '../src/hub.ts';
import { Room, type RoomSocket } from '../src/room.ts';
import { startServer } from '../src/server.ts';
import {
  MemoryStatsStore, SqlStatsStore, StatsTracker, buildReport, campusTime, deviceOf, reportText, statsResponse,
  type SessionRow, type SqlLike, type StatsStore,
} from '../src/stats/index.ts';
import { parseC2S } from '../src/validation.ts';
import { worldBuildingNames } from '../src/worldData.ts';
import { worldFilesFrom } from '../src/worldFiles.ts';

const MIN = 60_000, HOUR = 60 * MIN;
// 2026-12-01 18:00 UTC = 10 AM campus time (PST)
const T0 = Date.UTC(2026, 11, 1, 18, 0, 0);
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';

function tracker(store: StatsStore = new MemoryStatsStore()) {
  const clock = { t: T0 };
  const lines: string[] = [];
  let r = 0;
  const t = new StatsTracker({ store, now: () => clock.t, random: () => ((r = (r * 9301 + 49297) % 233280) / 233280), log: (l) => lines.push(l) });
  return { t, clock, store, lines };
}
const at = (p: number[], o: { zone?: string; interior?: string | null; m?: number } = {}) => ({ zone: o.zone ?? 'ucla', interior: o.interior ?? null, p, m: o.m });

test('stats: visits, people per hour and day, players online, new and returning people', () => {
  const { t, clock, store, lines } = tracker();
  t.join('p1', 'Ann', 'visitor-aaaa', { userAgent: PHONE, country: 'US' });
  t.join('p2', 'Bob', 'visitor-bbbb', { userAgent: MAC, country: 'CA' });
  assert.equal(t.online, 2);
  clock.t += 30 * MIN; t.tick();
  t.leave('p2');
  clock.t += 50 * MIN; t.tick(); // 11:20 AM: Ann still on, in the next hour
  t.leave('p1');
  // next day, Ann comes back
  clock.t = T0 + 24 * HOUR;
  t.join('p3', 'Ann', 'visitor-aaaa', { userAgent: PHONE });
  clock.t += 10 * MIN;
  t.leave('p3');

  const rows = store.sessions(0);
  assert.equal(rows.length, 3);
  assert.equal(rows.find((r) => r.name === 'Bob')!.lastSeen - T0, 30 * MIN);
  assert.ok(lines.some((l) => JSON.parse(l).stats === 'join') && lines.some((l) => JSON.parse(l).stats === 'leave'));
  assert.ok(!lines.some((l) => l.includes('Ann')), 'log lines carry no names');

  const r = t.report();
  assert.equal(r.onlineNow, 0);
  assert.equal(r.totals.people, 2);
  assert.equal(r.totals.visits, 3);
  assert.equal(r.totals.returningPeople, 1);
  assert.equal(r.totals.newPeople, 2);
  assert.equal(r.peakOnline.players, 2);
  assert.deepEqual(r.perHour.map((h) => [h.hour, h.people, h.peakOnline]), [
    ['2026-12-01 10:00', 2, 2],
    ['2026-12-01 11:00', 1, 1],
    ['2026-12-02 10:00', 1, 1],
  ]);
  assert.deepEqual(r.perDay.map((d) => [d.day, d.people, d.newPeople, d.visits, d.peakOnline]), [
    ['2026-12-01', 2, 2, 2, 2],
    ['2026-12-02', 1, 0, 1, 1],
  ]);
  assert.equal(r.byHourOfDay[10], 3);
  assert.deepEqual(r.devices, [{ key: 'mobile', count: 2 }, { key: 'desktop', count: 1 }]);
  assert.deepEqual(r.countries.map((c) => c.key).sort(), ['CA', 'US']);
  assert.ok(r.facts.length >= 4, r.facts.join('\n'));
  for (const f of r.facts) assert.ok(!f.includes('—'), `no em dash in facts: ${f}`);

  // a range that only covers the second day
  const day2 = t.report(0.5);
  assert.equal(day2.totals.people, 1);
  assert.equal(day2.totals.newPeople, 0, 'Ann first came the day before');
});

test('stats: distance on foot and on the bear, buildings and zones; jumps and huge steps are not travel', () => {
  const { t, store } = tracker();
  t.join('p1', 'Ann', 'visitor-aaaa');
  t.move('p1', at([0, 0, 0]), true);
  t.move('p1', at([3, 0, 4]), false); // 5 m walk
  t.move('p1', at([3, 0, 14], { m: 1 }), false); // 10 m on the bear
  t.move('p1', at([500, 0, 14]), false); // a 497 m step: a glitch, not travel
  t.move('p1', at([0, 0, 0], { interior: 'powell' }), true); // through a door
  t.move('p1', at([1, 0, 0], { interior: 'powell' }), false); // 1 m inside
  t.move('p1', at([0, 0, 0], { zone: 'rosebowl' }), true); // bus ride
  t.move('p1', at([0, 0, 0], { interior: 'powell' }), true);
  t.leave('p1');
  const s = store.sessions(0)[0]!;
  assert.equal(s.walkM, 6);
  assert.equal(s.bearM, 10);
  assert.deepEqual(s.zones, ['ucla', 'rosebowl']);
  assert.deepEqual(s.buildings, ['powell']);
});

test('stats: accepted actions are counted from the server messages that announce them', () => {
  const { t } = tracker();
  t.join('p1', 'Ann', 'visitor-aaaa');
  t.join('p2', 'Bob', 'visitor-bbbb');
  t.observe({ t: 'social:emote', from: 'p1', id: 'wave', ts: 0 });
  t.observe({ t: 'social:emote', from: 'p1', id: null, ts: 0 }); // a cancel is not an emote
  t.observe({ t: 'social:emote', from: 'p2', id: 'wave', ts: 0 });
  t.observe({ t: 'social:ping', from: 'p2', name: 'Bob', zone: 'ucla', ts: 0 });
  t.observe({ t: 'social:sit', from: 'p2', seat: 's1' });
  t.observe({ t: 'social:sit', from: 'p2', seat: null });
  t.observe({ t: 'activity:result', lobbyId: 'l', activity: 'bear-tag', ranking: [{ id: 'p2' }, { id: 'p1' }] }, 'p1');
  t.observe({ t: 'activity:result', lobbyId: 'l', activity: 'bear-tag', ranking: [{ id: 'p2' }, { id: 'p1' }] }, 'p2');
  t.observe({ t: 'mini:submitted', boardId: 'dash:a', accepted: true }, 'p1');
  t.observe({ t: 'mini:submitted', boardId: 'dash:a', accepted: false }, 'p1');
  t.observe({ t: 'rush:state', optedIn: true, players: 2, game: { lastWinner: 'p1' }, event: 'round-won' });
  const r = t.report();
  assert.deepEqual(r.emotes, [{ key: 'wave', count: 2 }]);
  assert.deepEqual(r.activities, [{ key: 'bear-tag', count: 2 }]);
  assert.deepEqual(r.minigames, [{ key: 'dash:a', count: 1 }]);
  const actions = Object.fromEntries(r.actions.map((a) => [a.key, a.count]));
  assert.deepEqual(actions, { chat: 1, sit: 1, 'rush:win': 1 });
});

test('stats: open visits are saved every few minutes, so a crash loses little; the report includes them live', () => {
  const store = new MemoryStatsStore();
  const { t, clock } = tracker(store);
  t.join('p1', 'Ann', 'visitor-aaaa');
  clock.t += 4 * MIN; t.tick();
  assert.equal(store.sessions(0)[0]!.lastSeen, T0, 'not yet');
  clock.t += 2 * MIN; t.tick();
  assert.equal(store.sessions(0)[0]!.lastSeen, T0 + 6 * MIN);
  assert.ok(store.presence(0).length >= 2, 'one row per minute with someone on');
  clock.t += 1 * MIN;
  const r = t.report();
  assert.equal(r.onlineNow, 1);
  assert.equal(r.totals.hoursPlayed, 0.1); // 7 minutes
});

test('stats: a report is reused for a minute (it is built on the game thread), with a live online count', () => {
  const { t, clock } = tracker();
  t.join('p1', 'Ann', 'visitor-aaaa');
  assert.equal(t.report().totals.people, 1);
  t.join('p2', 'Bob', 'visitor-bbbb');
  const cached = t.report();
  assert.equal(cached.totals.people, 1, 'same minute: the cached report');
  assert.equal(cached.onlineNow, 2, 'but the online count is live');
  assert.equal(t.report(1).totals.people, 2, 'another range is built on its own');
  clock.t += 60_000;
  assert.equal(t.report().totals.people, 2, 'a minute later: rebuilt');
});

test('stats: a client without a visitor id is counted by a salted hash of address and browser', () => {
  const { t, store } = tracker();
  t.join('p1', 'Ann', undefined, { ip: '10.0.0.1', userAgent: MAC });
  t.join('p2', 'Ann2', undefined, { ip: '10.0.0.1', userAgent: MAC });
  t.join('p3', 'Bob', undefined, { ip: '10.0.0.2', userAgent: MAC });
  for (const p of ['p1', 'p2', 'p3']) t.leave(p);
  const vids = store.sessions(0).map((s) => s.vid);
  assert.equal(new Set(vids).size, 2);
  for (const v of vids) assert.ok(v.startsWith('h-') && !v.includes('10.0.0'), v);
});

test('stats: the Hub reports joins (with the visitor id), movement, relocations, quests and leaves', () => {
  const store = new MemoryStatsStore();
  const ctx = { t: T0 };
  const stats = new StatsTracker({ store, now: () => ctx.t });
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [], stats });
  const conn = hub.connect({ send: () => {}, close: () => {}, info: { ip: '1.2.3.4', userAgent: PHONE } });
  const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
  send({ t: 'join', name: 'Ann', color: '#2774ae', vid: 'abcdef0123456789' });
  for (const x of [0, 3, 6]) { ctx.t += 1_000; send({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 0, 0], yaw: 0, anim: 'run' }); }
  send({ t: 'quest:done', questId: 'campus-run', ms: 60_000 });
  hub.tick();
  assert.equal(stats.online, 1);
  hub.disconnect(conn);
  assert.equal(stats.online, 0);
  const [s] = store.sessions(0);
  assert.equal(s!.vid, 'abcdef0123456789');
  assert.equal(s!.name, 'Ann');
  assert.equal(s!.device, 'mobile');
  assert.equal(s!.walkM, 6);
  assert.equal(s!.events['quest:campus-run'], 1);
});

test('stats: join keeps a well-formed visitor id and drops anything else', () => {
  const ok = parseC2S(JSON.stringify({ t: 'join', name: 'A', color: '', vid: 'abcdef0123456789' }));
  assert.ok(ok.ok && ok.msg.t === 'join' && ok.msg.vid === 'abcdef0123456789');
  for (const vid of ['short', 'has spaces in it!!', 'x'.repeat(65), 42]) {
    const r = parseC2S(JSON.stringify({ t: 'join', name: 'A', color: '', vid }));
    assert.ok(r.ok && r.msg.t === 'join' && r.msg.vid === undefined, String(vid));
  }
});

test('stats: device classes from user agents', () => {
  assert.equal(deviceOf(PHONE), 'mobile');
  assert.equal(deviceOf(MAC), 'desktop');
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet');
  assert.equal(deviceOf('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'), 'tablet');
  assert.equal(deviceOf('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'), 'mobile');
  assert.equal(deviceOf(undefined), 'unknown');
});

test('stats: campus time follows daylight saving', () => {
  assert.deepEqual(campusTime(Date.UTC(2026, 6, 1, 19)), { day: '2026-07-01', hour: 12 }); // PDT
  assert.deepEqual(campusTime(Date.UTC(2026, 11, 1, 7, 30)), { day: '2026-11-30', hour: 23 }); // PST
});

test('stats: buildings are reported by name, from the zone files', () => {
  const names = worldBuildingNames([worldFilesFrom('test', { 'ucla.json': { buildings: [{ id: 'way/1', name: 'Powell Library' }, { id: 'way/2' }] } })]);
  assert.equal(names('way/1'), 'Powell Library');
  assert.equal(names('way/2'), undefined);
  const row: SessionRow = {
    id: 's', vid: 'v', name: 'Ann', started: T0, lastSeen: T0 + MIN, walkM: 0, bearM: 0, zones: ['ucla'],
    buildings: ['way/1', 'way/2'], events: {}, device: 'desktop', country: null,
  };
  const r = buildReport({ sessions: [row], presence: [], firstSeen: new Map([['v', T0]]), now: T0 + MIN, since: 0, onlineNow: 0, placeName: names });
  assert.deepEqual(r.topBuildings, [{ key: 'way/1', count: 1, name: 'Powell Library' }, { key: 'way/2', count: 1 }]);
  assert.ok(r.facts.includes('The most visited building is Powell Library (1 visit).'), r.facts.join('\n'));
});

test('stats: a report over no data says so', () => {
  const r = buildReport({ sessions: [], presence: [], firstSeen: new Map(), now: T0, since: 0, onlineNow: 0 });
  assert.equal(r.totals.people, 0);
  assert.deepEqual(r.facts, ['Nobody has played in this range yet.']);
  assert.match(reportText(r), /Online now: 0/);
});

test('stats: /stats is plain text by default, JSON on request, and takes a range', () => {
  const { t } = tracker();
  t.join('p1', 'Ann', 'visitor-aaaa');
  const get = (q: string) => statsResponse(new URL(`http://x/stats${q}`), (d) => t.report(d));
  const text = get('');
  assert.equal(text.status, 200);
  assert.match(text.contentType, /text\/plain/);
  assert.match(text.body, /Online now: 1/);
  const json = get('?format=json');
  assert.match(json.contentType, /application\/json/);
  assert.equal(JSON.parse(json.body).onlineNow, 1);
  assert.equal(get('?days=0').status, 400);
  assert.equal(get('?days=abc').status, 400);
  assert.equal(get('?days=all').status, 200);
  assert.equal(get('?days=30').status, 200);
});

test('stats: Room passes the address and browser on to the statistics', () => {
  const store = new MemoryStatsStore();
  const stats = new StatsTracker({ store, now: Date.now });
  const room = new Room({ hub: new Hub({ now: Date.now, random: () => 0, classrooms: () => [], stats }) });
  const handlers = new Map<string, ((ev: { data: unknown }) => void)[]>();
  const ws: RoomSocket = {
    send: () => {}, close: () => {},
    addEventListener: (type: string, cb: (ev: { data: unknown }) => void) => { handlers.set(type, [...(handlers.get(type) ?? []), cb]); },
  };
  room.accept(ws, '1.1.1.1', { userAgent: PHONE, country: 'MX' });
  for (const cb of handlers.get('message')!) cb({ data: JSON.stringify({ t: 'join', name: 'Ann', color: '' }) });
  for (const cb of handlers.get('close')!) cb({ data: undefined });
  const [s] = store.sessions(0);
  assert.equal(s!.device, 'mobile');
  assert.equal(s!.country, 'MX');
});

test('stats: the Node server serves /stats', async () => {
  const srv = await startServer({ port: 0, host: '127.0.0.1', classrooms: () => [] });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.port}/stats?format=json`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal((await res.json() as { onlineNow: number }).onlineNow, 0);
  } finally { await srv.close(); }
});

// The Durable Object store, run on node:sqlite (same SQLite dialect) when this Node has it.
let sqlite: { DatabaseSync: new (path: string) => { prepare(q: string): { all(...b: unknown[]): Record<string, unknown>[] } } } | null = null;
try { sqlite = await import('node:sqlite') as unknown as typeof sqlite; } catch { /* older Node: skipped */ }

test('stats: SqlStatsStore keeps visits and the online series in SQLite', { skip: sqlite ? false : 'node:sqlite unavailable' }, () => {
  const db = new sqlite!.DatabaseSync(':memory:');
  const sql: SqlLike = { exec: (q, ...b) => { const rows = db.prepare(q).all(...b); return { toArray: () => rows }; } };
  const store = new SqlStatsStore(sql);
  new SqlStatsStore(sql); // creating it again on an existing database is fine
  const row: SessionRow = {
    id: 's1', vid: 'v1', name: 'Ann', started: T0, lastSeen: T0 + MIN, walkM: 12.34, bearM: 0,
    zones: ['ucla'], buildings: ['powell'], events: { 'emote:wave': 2 }, device: 'desktop', country: null,
  };
  store.saveSession(row);
  store.saveSession({ ...row, lastSeen: T0 + 2 * MIN, buildings: ['powell', 'royce'] });
  store.saveSession({ ...row, id: 's2', started: T0 + HOUR, lastSeen: T0 + HOUR });
  store.notePresence(100, 3);
  store.notePresence(100, 2);
  store.notePresence(101, 1);
  const got = store.sessions(0).sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(got.length, 2);
  assert.deepEqual(got[0], { ...row, walkM: 12.3, lastSeen: T0 + 2 * MIN, buildings: ['powell', 'royce'] });
  assert.equal(store.sessions(T0 + 30 * MIN).length, 1);
  assert.deepEqual(store.presence(0), [{ minute: 100, players: 3 }, { minute: 101, players: 1 }]);
  assert.deepEqual(store.presence(101), [{ minute: 101, players: 1 }]);
  assert.deepEqual([...store.firstSeen()], [['v1', T0]]);
});
