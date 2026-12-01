// Pure checks of the WebSocket origin policy and the per-address accounting behind reverse proxies (no sockets).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientAddress, originAllowed } from '../src/server.ts';

test('originAllowed: same origin, localhost dev servers and header-less clients pass; other sites do not', () => {
  // not a browser (native client, curl, tests): no Origin header
  assert.equal(originAllowed(undefined, 'play.example.org'), true);
  assert.equal(originAllowed('', 'play.example.org'), true);
  // same origin: the page was served by the host the socket goes to (any scheme, port included in Host)
  assert.equal(originAllowed('https://play.example.org', 'play.example.org'), true);
  assert.equal(originAllowed('http://play.example.org:8787', 'play.example.org:8787'), true);
  assert.equal(originAllowed('https://PLAY.example.org', 'play.example.org'), true);
  assert.equal(originAllowed('http://play.example.org:8787', 'play.example.org'), false, 'another port is another origin');
  // vite dev / preview on this machine
  assert.equal(originAllowed('http://localhost:5173', '127.0.0.1:8787'), true);
  assert.equal(originAllowed('http://127.0.0.1:4173', 'game.internal:8787'), true);
  assert.equal(originAllowed('http://[::1]:5173', 'game.internal:8787'), true);
  // other web sites, look-alikes and junk
  assert.equal(originAllowed('https://evil.example', 'play.example.org'), false);
  assert.equal(originAllowed('https://play.example.org.evil.example', 'play.example.org'), false);
  assert.equal(originAllowed('https://localhost.evil.example', 'play.example.org'), false);
  assert.equal(originAllowed('null', 'play.example.org'), false, 'sandboxed frames / file: pages');
  assert.equal(originAllowed('file:///tmp/x.html', 'play.example.org'), false);
  assert.equal(originAllowed('javascript:alert(1)', 'play.example.org'), false);
  assert.equal(originAllowed('not a url', 'play.example.org'), false);
});

test('originAllowed: allow-list entries are exact origins, "*" turns the check off, X-Forwarded-Host counts when passed', () => {
  const allowed = ['https://campus.example.edu', 'https://beta.example.edu/'];
  assert.equal(originAllowed('https://campus.example.edu', 'internal:8787', allowed), true);
  assert.equal(originAllowed('https://beta.example.edu', 'internal:8787', allowed), true, 'a trailing slash in the list is tolerated');
  assert.equal(originAllowed('http://campus.example.edu', 'internal:8787', allowed), false, 'scheme is part of the origin');
  assert.equal(originAllowed('https://campus.example.edu:444', 'internal:8787', allowed), false);
  assert.equal(originAllowed('https://evil.example', 'internal:8787', ['*']), true);
  // behind a trusted proxy the caller passes X-Forwarded-Host (first entry is the public host)
  assert.equal(originAllowed('https://play.example.org', 'internal:8787', [], 'play.example.org, proxy.internal'), true);
  assert.equal(originAllowed('https://play.example.org', 'internal:8787', [], 'other.example.org'), false);
  assert.equal(originAllowed('https://play.example.org', 'internal:8787'), false, 'the forwarded host is ignored unless the caller trusts it');
});

test('clientAddress: the socket address by default; behind N trusted proxies the N-th X-Forwarded-For entry from the right', () => {
  const req = (xff: string | string[] | undefined, remote: string | undefined = '10.0.0.9') => ({ headers: xff === undefined ? {} : { 'x-forwarded-for': xff }, socket: { remoteAddress: remote } });
  // no proxy trusted: a client cannot move itself to another bucket with a forged header
  assert.equal(clientAddress(req('1.2.3.4')), '10.0.0.9');
  assert.equal(clientAddress(req('1.2.3.4'), 0), '10.0.0.9');
  assert.equal(clientAddress({ headers: {}, socket: {} }), 'unknown');
  // one proxy: it appended the address it saw; whatever the client sent before that is ignored
  assert.equal(clientAddress(req('203.0.113.7'), 1), '203.0.113.7');
  assert.equal(clientAddress(req('6.6.6.6, 203.0.113.7'), 1), '203.0.113.7', 'forged entries sit to the left');
  // two proxies (CDN + load balancer)
  assert.equal(clientAddress(req('6.6.6.6, 203.0.113.7, 198.51.100.2'), 2), '203.0.113.7');
  assert.equal(clientAddress(req(['6.6.6.6', '203.0.113.7, 198.51.100.2']), 2), '203.0.113.7', 'repeated headers are joined');
  // fewer entries than proxies / no header at all: fall back safely
  assert.equal(clientAddress(req('203.0.113.7'), 3), '203.0.113.7');
  assert.equal(clientAddress(req(undefined), 1), '10.0.0.9');
  assert.equal(clientAddress(req('  ,  '), 1), '10.0.0.9');
  assert.equal(clientAddress(req('x'.repeat(500)), 1).length, 64, 'a huge header cannot bloat the per-address map');
});
