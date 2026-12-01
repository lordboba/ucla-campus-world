import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import type { C2S, S2C } from '../../shared/types.ts';
import { ClassroomStore } from '../src/classrooms.ts';
import { clientAddress, originAllowed, startServer, type GameServer } from '../src/server.ts';
import { resolveSafe } from '../src/static.ts';

const tmp = mkdtempSync(path.join(tmpdir(), 'campus-server-'));
const dist = path.join(tmp, 'dist');
let srv: GameServer;

before(async () => {
  mkdirSync(path.join(dist, 'assets'), { recursive: true });
  mkdirSync(path.join(dist, 'world'), { recursive: true });
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>campus</title>');
  writeFileSync(path.join(dist, 'assets/app-abc123.js'), 'console.log(1);' + ' '.repeat(2000));
  writeFileSync(path.join(dist, 'world/ucla.json'), '{"id":"ucla"}');
  writeFileSync(path.join(dist, 'pic.webp'), Buffer.from([1, 2, 3]));
  writeFileSync(path.join(tmp, 'secret.txt'), 'TOP SECRET');
  srv = await startServer({
    port: 0,
    host: '127.0.0.1',
    clientDist: dist,
    classrooms: () => [{ id: 'T-100', osmBuildingId: 'way/1' }],
    random: () => 0,
    snapMs: 20,
    heartbeatMs: 60,
    intermissionMs: 150,
    minClaimMs: 0,          // the anti-spoof delays have their own tests below
    spaceChangeMinMs: 0,
  });
});
after(async () => {
  await srv.close();
  rmSync(tmp, { recursive: true, force: true });
});

function get(p: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

class Client {
  ws: WebSocket;
  inbox: S2C[] = [];
  private waiters: Array<() => void> = [];
  constructor(opts: object = {}) {
    this.ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`, opts);
    this.ws.on('message', (d) => {
      this.inbox.push(JSON.parse(d.toString()));
      this.waiters.splice(0).forEach((w) => w());
    });
  }
  open() { return new Promise<this>((res, rej) => { this.ws.once('open', () => res(this)); this.ws.once('error', rej); }); }
  send(m: C2S | string) { this.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
  closed() { return new Promise<number>((res) => this.ws.once('close', (code) => res(code))); }
  /** Wait for (and remove) the first message matching the predicate. */
  async next<T extends S2C['t']>(t: T, pred: (m: Extract<S2C, { t: T }>) => boolean = () => true, ms = 3000): Promise<Extract<S2C, { t: T }>> {
    const deadline = Date.now() + ms;
    for (;;) {
      const i = this.inbox.findIndex((m) => m.t === t && pred(m as Extract<S2C, { t: T }>));
      if (i >= 0) return this.inbox.splice(i, 1)[0] as Extract<S2C, { t: T }>;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timeout waiting for '${t}'; inbox: ${JSON.stringify(this.inbox.filter((m) => m.t !== 'snap')).slice(0, 400)}`);
      await new Promise<void>((res) => { const timer = setTimeout(res, left); this.waiters.push(() => { clearTimeout(timer); res(); }); });
    }
  }
}

test('http: healthz, static files with MIME types, SPA fallback, traversal safety', async () => {
  const h = await get('/healthz');
  assert.equal(h.status, 200);
  assert.match(String(h.headers['content-type']), /^application\/json/);
  assert.deepEqual(JSON.parse(h.body.toString()), { ok: true, players: 0 });

  const index = await get('/');
  assert.equal(index.status, 200);
  assert.match(String(index.headers['content-type']), /^text\/html/);
  assert.match(index.body.toString(), /campus/);
  assert.equal(index.headers['cache-control'], 'no-cache');

  const js = await get('/assets/app-abc123.js?v=1');
  assert.match(String(js.headers['content-type']), /^text\/javascript/);
  assert.match(String(js.headers['cache-control']), /immutable/);
  assert.equal(js.body.length, 2015);
  const gz = await get('/assets/app-abc123.js', { 'accept-encoding': 'gzip, br' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.ok(gz.body.length < 500);

  assert.match(String((await get('/world/ucla.json')).headers['content-type']), /^application\/json/);
  const webp = await get('/pic.webp');
  assert.equal(webp.headers['content-type'], 'image/webp');
  assert.deepEqual([...webp.body], [1, 2, 3]);
  const head = await get('/pic.webp', {}, 'HEAD');
  assert.deepEqual([head.status, head.headers['content-length'], head.body.length], [200, '3', 0]);

  const spa = await get('/some/client/route');
  assert.equal(spa.status, 200);
  assert.match(spa.body.toString(), /campus/);
  assert.equal((await get('/assets/missing.js')).status, 404);
  assert.equal((await get('/', {}, 'POST')).status, 405);
  assert.equal((await get('/ws')).status, 426);

  for (const p of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt', '/..\\secret.txt', '/%00', '/%zz', '//../secret.txt', '/world/%2e%2e/%2e%2e/secret.txt']) {
    const r = await get(p);
    assert.ok(r.status === 400 || r.status === 404, `${p} -> ${r.status}`);
    assert.doesNotMatch(r.body.toString(), /TOP SECRET/, p);
  }
  assert.equal(resolveSafe('/srv/dist', '/a/../../etc/passwd'), null);
  assert.equal(resolveSafe('/srv/dist', '/a/b.js'), '/srv/dist/a/b.js');
  assert.equal(resolveSafe('/srv/dist', '//etc/passwd'), '/srv/dist/etc/passwd');
});

test('ws: upgrade only on /ws', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/other`);
  const err = await new Promise<Error>((res) => ws.once('error', res));
  assert.match(err.message, /404/);
});

test('two real clients: join / state / snap / chat / claim / leave', async () => {
  const a = await new Client().open();
  a.send({ t: 'join', name: '  Alice  ', color: '#2774AE' });
  const wa = await a.next('welcome');
  assert.equal(wa.players.length, 1);
  assert.deepEqual([wa.players[0]!.name, wa.players[0]!.color], ['Alice', '#2774ae']);
  assert.deepEqual(wa.game, { round: 0, targetClassroomId: null, endsAt: 0, scores: {} }); // Class Rush is opt-in
  assert.ok(Math.abs(wa.serverTime - Date.now()) < 2000);

  const b = await new Client().open();
  b.send({ t: 'join', name: 'Bob', color: 'not-a-colour' });
  const wb = await b.next('welcome');
  assert.equal(wb.players.length, 2);
  assert.notEqual(wb.id, wa.id);
  const joined = await a.next('joined');
  assert.equal(joined.player.id, wb.id);
  assert.match(joined.player.color, /^#[0-9a-f]{6}$/);
  assert.deepEqual(JSON.parse((await get('/healthz')).body.toString()), { ok: true, players: 2 });

  // state -> snap
  a.send({ t: 'state', zone: 'ucla', interior: null, room: null, p: [12.5, 1, -40], yaw: 1.25, anim: 'run' });
  const snap = await b.next('snap', (m) => m.players.some((p) => p.id === wa.id && p.p[0] === 12.5));
  assert.equal(snap.players.length, 2);
  assert.deepEqual(snap.players.find((p) => p.id === wa.id), {
    id: wa.id, name: 'Alice', color: '#2774ae', zone: 'ucla', interior: null, room: null, p: [12.5, 1, -40], yaw: 1.25, anim: 'run',
  });
  // snapshots arrive continuously while somebody moves (every 20 ms in this test, 100 ms in production) ...
  const n0 = b.inbox.filter((m) => m.t === 'snap').length;
  for (let i = 1; i <= 10; i++) {
    a.send({ t: 'state', zone: 'ucla', interior: null, room: null, p: [12.5 + i * 0.1, 1, -40], yaw: 1.25, anim: 'run' });
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(b.inbox.filter((m) => m.t === 'snap').length - n0 >= 4);
  // ... and stop (apart from a 1 Hz keep-alive) when nobody does
  await new Promise((r) => setTimeout(r, 60));
  const n1 = b.inbox.filter((m) => m.t === 'snap').length;
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(b.inbox.filter((m) => m.t === 'snap').length - n1 <= 1);

  // malformed input -> error, connection survives
  a.send('this is not json');
  assert.equal((await a.next('error')).message, 'invalid JSON');
  a.send({ t: 'state', zone: 'mars', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' } as unknown as C2S);
  assert.match((await a.next('error')).message, /zone/);
  a.ws.send(Buffer.from([1, 2, 3]));
  assert.equal((await a.next('error')).message, 'text frames only');

  // ping/pong
  a.send({ t: 'ping', ts: 1234 });
  const pong = await a.next('pong');
  assert.equal(pong.ts, 1234);

  // chat goes to both
  b.send({ t: 'chat', text: '  go bruins!  ' });
  for (const c of [a, b]) {
    const chat = await c.next('chat');
    assert.deepEqual([chat.id, chat.name, chat.text], [wb.id, 'Bob', 'go bruins!']);
  }

  // Class Rush: opt in (both), then a claim is rejected until the server has seen Bob inside the target room
  b.send({ t: 'claim', classroomId: 'T-100' });
  assert.match((await b.next('error')).message, /opt in/);
  a.send({ t: 'rush:opt', in: true });
  const r0 = await a.next('rush:state', (m) => m.event === 'round-start');
  assert.equal(r0.game!.targetClassroomId, 'T-100');
  assert.ok(r0.game!.endsAt > Date.now() + 170_000);
  b.send({ t: 'rush:opt', in: true });
  await b.next('rush:state', (m) => m.players === 2);
  b.send({ t: 'claim', classroomId: 'T-100' });
  assert.match((await b.next('error')).message, /claim rejected/);
  b.send({ t: 'state', zone: 'ucla', interior: 'way/1', room: 'T-100', p: [5, 4, 5], yaw: 0, anim: 'idle' });
  b.send({ t: 'claim', classroomId: 'T-100' });
  const won = await a.next('rush:state', (m) => m.event === 'round-won');
  assert.deepEqual(won.game!.scores, { [wa.id]: 0, [wb.id]: 100 });
  assert.equal(won.game!.lastWinner, wb.id);
  // Alice arrives during the intermission: +25
  a.send({ t: 'state', zone: 'ucla', interior: 'way/1', room: 'T-100', p: [6, 4, 5], yaw: 0, anim: 'idle' });
  a.send({ t: 'claim', classroomId: 'T-100' });
  const late = await b.next('rush:state', (m) => m.game!.scores[wa.id] === 25);
  assert.equal(late.event, undefined);
  // intermission (150 ms here) ends -> round 2
  const start = await a.next('rush:state', (m) => m.event === 'round-start');
  assert.equal(start.game!.round, 2);
  assert.deepEqual(start.game!.scores, { [wa.id]: 25, [wb.id]: 100 });

  // leave
  const gone = b.closed();
  b.ws.close();
  await gone;
  assert.deepEqual(await a.next('left'), { t: 'left', id: wb.id });
  const g = await a.next('rush:state', (m) => !(wb.id in m.game!.scores));
  assert.deepEqual(g.game!.scores, { [wa.id]: 25 });
  a.ws.close();
  await a.closed();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(srv.hub.playerCount, 0);
  assert.equal(srv.hub.game.currentPhase, 'idle');
});

test('oversized frames (> 4 KB) close the socket with 1009; server keeps running', async () => {
  const c = await new Client().open();
  c.send({ t: 'join', name: 'Big', color: '' });
  await c.next('welcome');
  const closed = c.closed();
  c.ws.send('x'.repeat(5000));
  assert.equal(await closed, 1009);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(JSON.parse((await get('/healthz')).body.toString()), { ok: true, players: 0 });
  // the one exception: a minigame submission carries a ghost and may be larger; it is answered, not closed.
  // Any other mini:* frame of that size is closed like everything else.
  const m = await new Client().open();
  m.send({ t: 'join', name: 'Ghost', color: '' });
  await m.next('welcome');
  m.send({ t: 'mini:submit', boardId: 'tunnel-dash:dash-normal-1', score: 60_000, ghost: 'A'.repeat(6000) });
  const reply = await m.next('mini:submitted' as never) as unknown as { accepted: boolean };
  assert.equal(reply.accepted, false);
  const closedTop = m.closed();
  m.ws.send(JSON.stringify({ t: 'mini:top', boardId: 'free-throw', pad: 'x'.repeat(6000) }));
  assert.equal(await closedTop, 1009);
});

test('heartbeat drops sockets that stop answering pings', async () => {
  const dead = await new Client({ autoPong: false }).open();
  const healthy = await new Client().open();
  dead.send({ t: 'join', name: 'Zombie', color: '' });
  healthy.send({ t: 'join', name: 'Alive', color: '' });
  const wd = await dead.next('welcome');
  await healthy.next('welcome');
  const code = await dead.closed();           // terminated by the server within ~2 heartbeats (60 ms each)
  assert.equal(code, 1006);
  assert.deepEqual(await healthy.next('left'), { t: 'left', id: wd.id });
  await new Promise((r) => setTimeout(r, 200)); // several more heartbeats
  assert.equal(healthy.ws.readyState, WebSocket.OPEN);
  assert.equal(srv.hub.playerCount, 1);
  healthy.ws.close();
  await healthy.closed();
});

test('ClassroomStore: tolerates a missing file, loads when it appears, keeps last good list on garbage', async () => {
  const file = path.join(tmp, 'classrooms.json');
  const store = new ClassroomStore([file]);
  store.reload();
  assert.equal(store.source, 'builtin');
  assert.ok(store.get().length >= 1);
  store.watch(25);
  try {
    writeFileSync(file, JSON.stringify({ generatedAt: 'x', sources: [], classrooms: [
      { id: 'BOELTER-3400', osmBuildingId: 'way/5' }, { id: 'MOORE-100' }, { id: '' }, { nope: 1 }, { id: 'MOORE-100' },
    ] }));
    const until = Date.now() + 3000;
    while (store.source === 'builtin' && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(store.get(), [{ id: 'BOELTER-3400', osmBuildingId: 'way/5' }, { id: 'MOORE-100' }]);
    writeFileSync(file, '{"classrooms": [ {"id": "HALF-WRIT');
    store.reload();
    assert.equal(store.get().length, 2);
  } finally {
    store.close();
  }
});


test('sockets that never join are closed after the join timeout and do not lock others out', async () => {
  const s2 = await startServer({ port: 0, host: '127.0.0.1', classrooms: () => [{ id: 'T-100' }], joinTimeoutMs: 120, maxConnections: 3, maxConnectionsPerIp: 3 });
  try {
    const url = `ws://127.0.0.1:${s2.port}/ws`;
    const idle = [new WebSocket(url), new WebSocket(url), new WebSocket(url)];
    const closes = idle.map((w) => new Promise<number>((res) => w.on('close', (code) => res(code))));
    await Promise.all(idle.map((w) => new Promise((res) => w.on('open', res))));
    // full: a 4th connection is refused
    const refused = await new Promise<string>((res) => { const w = new WebSocket(url); w.on('error', (e) => res(String(e))); w.on('open', () => res('open')); });
    assert.match(refused, /429|503/);
    assert.deepEqual(await Promise.all(closes), [1008, 1008, 1008]);
    // slots are free again, and a joined socket outlives the timeout
    const ok = new WebSocket(url);
    await new Promise((res) => ok.on('open', res));
    ok.send(JSON.stringify({ t: 'join', name: 'Late', color: '#2774ae' }));
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(ok.readyState, WebSocket.OPEN);
    assert.equal(s2.hub.playerCount, 1);
    ok.close();
  } finally { await s2.close(); }
});

test('per-address connection limit answers 429', async () => {
  const s2 = await startServer({ port: 0, host: '127.0.0.1', classrooms: () => [{ id: 'T-100' }], maxConnectionsPerIp: 2 });
  try {
    const url = `ws://127.0.0.1:${s2.port}/ws`;
    const a = new WebSocket(url), b = new WebSocket(url);
    await Promise.all([a, b].map((w) => new Promise((res) => w.on('open', res))));
    const third = await new Promise<string>((res) => { const w = new WebSocket(url); w.on('error', (e) => res(String(e))); w.on('open', () => res('open')); });
    assert.match(third, /429/);
    a.close();
    await new Promise((r) => setTimeout(r, 100));
    const again = new WebSocket(url);
    await new Promise((res, rej) => { again.on('open', res); again.on('error', rej); });
    again.close(); b.close();
  } finally { await s2.close(); }
});

// ---- weather wiring (server.ts): S2CWeather on join and on change; the suite never touches the network ----
test('weather: fallback report on join (live fetching is off by default), broadcast when a refresh changes it', async () => {
  const c = await new Client().open();
  c.send({ t: 'join', name: 'Wx', color: '#123456' });
  await c.next('welcome');
  const first = await c.next('weather');
  assert.deepEqual(first.weather.map((w) => w.zone), ['ucla', 'rosebowl', 'jrs']);
  assert.ok(first.weather.every((w) => w.source === 'fallback' && w.condition === 'clear'));
  await srv.weather.refresh(true); // fetching disabled -> still fallback -> nothing new is broadcast
  assert.ok(first.weather.every((w) => w.source === 'fallback'));
  c.ws.close();

  // a server with an injected (fake) api.weather.gov: the joined player is told when the first refresh lands
  const fake = (async (url: string) => {
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    if (/\/points\//.test(url)) return json({ properties: { observationStations: 'https://api.weather.gov/gridpoints/X/1,1/stations', forecastHourly: null } });
    if (/\/stations$/.test(url)) return json({ features: [{ properties: { stationIdentifier: 'KTST' } }] });
    if (/observations\/latest$/.test(url)) return json({ properties: { timestamp: new Date().toISOString(), textDescription: 'Light Rain', temperature: { unitCode: 'wmoUnit:degC', value: 12 }, cloudLayers: [{ amount: 'OVC' }], precipitationLastHour: { unitCode: 'wmoUnit:mm', value: 2 } } });
    return { ok: false, status: 404, json: async () => ({}) };
  }) as import('../src/weather/index.ts').FetchLike;
  const s2 = await startServer({ port: 0, host: '127.0.0.1', classrooms: () => [{ id: 'T-100' }], weather: { fetchImpl: fake, zones: [{ zone: 'ucla', lat: 34.07, lon: -118.44 }] } });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${s2.port}/ws`);
    const got: S2C[] = [];
    ws.on('message', (d) => got.push(JSON.parse(d.toString())));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'join', name: 'Rainy', color: '#abcdef' }));
    const until = async (pred: () => boolean) => { const t0 = Date.now(); while (!pred() && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 10)); assert.ok(pred()); };
    await until(() => got.some((m) => m.t === 'weather'));
    await s2.weather.refresh(true);
    await until(() => got.filter((m) => m.t === 'weather').length >= 2);
    const last = got.filter((m) => m.t === 'weather').pop() as Extract<S2C, { t: 'weather' }>;
    assert.equal(last.weather[0]!.source, 'nws');
    assert.equal(last.weather[0]!.station, 'KTST');
    assert.ok(last.weather[0]!.precipMmH > 0);
    ws.close();
  } finally { await s2.close(); }
});


test('ws origin check: same-origin, localhost and header-less clients connect; foreign sites get 403 unless allow-listed', async () => {
  const attempt = (port: number, headers: Record<string, string>) => new Promise<string>((res) => {
    const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    w.on('open', () => { w.close(); res('open'); });
    w.on('error', (e) => res(String(e)));
  });
  assert.equal(await attempt(srv.port, {}), 'open');
  assert.equal(await attempt(srv.port, { origin: `http://127.0.0.1:${srv.port}` }), 'open');
  assert.equal(await attempt(srv.port, { origin: 'http://localhost:5173' }), 'open');
  assert.match(await attempt(srv.port, { origin: 'https://evil.example' }), /403/);
  assert.match(await attempt(srv.port, { origin: 'null' }), /403/);
  const s2 = await startServer({ port: 0, host: '127.0.0.1', classrooms: () => [{ id: 'T-100' }], allowedOrigins: ['https://play.example.org'], trustProxy: 1, maxConnectionsPerIp: 1 });
  try {
    assert.equal(await attempt(s2.port, { origin: 'https://play.example.org' }), 'open');
    assert.match(await attempt(s2.port, { origin: 'https://evil.example' }), /403/);
    // behind a trusted proxy: X-Forwarded-Host counts as "same origin", and the per-IP cap follows X-Forwarded-For
    assert.equal(await attempt(s2.port, { origin: 'https://campus.example', 'x-forwarded-host': 'campus.example' }), 'open');
    const hold = (ip: string) => new Promise<WebSocket | string>((res) => { const w = new WebSocket(`ws://127.0.0.1:${s2.port}/ws`, { headers: { 'x-forwarded-for': `6.6.6.6, ${ip}` } }); w.on('open', () => res(w)); w.on('error', (e) => res(String(e))); });
    const one = await hold('10.0.0.1');
    assert.ok(typeof one !== 'string');
    assert.match(String(await hold('10.0.0.1')), /429/);       // same client address: capped at 1
    const other = await hold('10.0.0.2');                      // another client behind the same proxy is fine
    assert.ok(typeof other !== 'string');
    (one as WebSocket).close(); (other as WebSocket).close();
  } finally { await s2.close(); }
  assert.equal(originAllowed('https://a.example', 'a.example'), true);
  assert.equal(originAllowed('https://a.example', 'b.example'), false);
  assert.equal(originAllowed('https://a.example', 'b.example', ['*']), true);
  assert.equal(originAllowed('ftp://a.example', 'a.example'), false);
  assert.equal(clientAddress({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, socket: { remoteAddress: '9.9.9.9' } }, 0), '9.9.9.9');
  assert.equal(clientAddress({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, socket: { remoteAddress: '9.9.9.9' } }, 1), '2.2.2.2');
  assert.equal(clientAddress({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, socket: { remoteAddress: '9.9.9.9' } }, 2), '1.1.1.1');
  assert.equal(clientAddress({ headers: {}, socket: { remoteAddress: '9.9.9.9' } }, 1), '9.9.9.9');
});
