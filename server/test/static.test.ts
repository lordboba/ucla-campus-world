import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { serveStatic } from '../src/static.ts';

test('gzip responses are cached per file version: same bytes on repeat, fresh bytes after the file changes', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'campus-static-'));
  const file = path.join(root, 'world.json');
  const server = http.createServer((req, res) => serveStatic(root, req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const get = (method = 'GET') => new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    http.request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: '/world.json', method, headers: { 'accept-encoding': 'gzip' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject).end();
  });
  try {
    const v1 = JSON.stringify({ v: 1, pad: 'a'.repeat(5000) });
    writeFileSync(file, v1);
    const first = await get();   // streamed (chunked), fills the cache
    assert.equal(first.headers['content-encoding'], 'gzip');
    assert.equal(first.headers['content-length'], undefined);
    assert.equal(gunzipSync(first.body).toString(), v1);
    const second = await get();  // served from the cache with a length
    assert.equal(second.headers['content-length'], String(second.body.length));
    assert.deepEqual(second.body, first.body);
    assert.equal((await get('HEAD')).body.length, 0);

    // same size, different content and mtime: the stale entry must not be served
    const v2 = JSON.stringify({ v: 2, pad: 'b'.repeat(5000) });
    writeFileSync(file, v2);
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(gunzipSync((await get()).body).toString(), v2);
    assert.equal(gunzipSync((await get()).body).toString(), v2);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});
