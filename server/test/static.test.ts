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

test('conditional GET: unchanged files answer 304 with no body (ETag and Last-Modified); changed files are sent again', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'campus-static-'));
  const file = path.join(root, 'model.glb');
  const server = http.createServer((req, res) => serveStatic(root, req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const get = (headers: Record<string, string> = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    http.request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: '/model.glb', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject).end();
  });
  try {
    writeFileSync(file, Buffer.alloc(4096, 7));
    const first = await get();
    assert.equal(first.status, 200);
    assert.equal(first.body.length, 4096);
    assert.equal(first.headers['cache-control'], 'no-cache');
    const etag = String(first.headers.etag), modified = String(first.headers['last-modified']);
    assert.match(etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    const same: Record<string, string>[] = [{ 'if-none-match': etag }, { 'if-none-match': `"other", ${etag}` }, { 'if-none-match': '*' }, { 'if-modified-since': modified }];
    for (const h of same) {
      const again = await get(h);
      assert.equal(again.status, 304, JSON.stringify(h));
      assert.equal(again.body.length, 0);
      assert.equal(again.headers.etag, etag);
    }
    // a different tag wins over a matching date; garbage validators are ignored
    assert.equal((await get({ 'if-none-match': '"nope"', 'if-modified-since': modified })).status, 200);
    assert.equal((await get({ 'if-modified-since': 'not a date' })).status, 200);
    assert.equal((await get({ 'if-none-match': 'x'.repeat(5000) })).status, 200);
    // the file changes: the old validators no longer match
    writeFileSync(file, Buffer.alloc(4097, 9));
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    const changed = await get({ 'if-none-match': etag, 'if-modified-since': modified });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.length, 4097);
    assert.notEqual(changed.headers.etag, etag);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('Cloudflare host config files in the build root (_headers) are not served', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'campus-static-'));
  writeFileSync(path.join(root, '_headers'), '/assets/*\n  Cache-Control: immutable\n');
  writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
  const server = http.createServer((req, res) => serveStatic(root, req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const status = (p: string) => new Promise<number>((resolve, reject) => {
    http.request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: p }, (res) => { res.resume(); resolve(res.statusCode ?? 0); })
      .on('error', reject).end();
  });
  try {
    assert.equal(await status('/_headers'), 404);
    assert.equal(await status('/index.html'), 200);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  }
});
