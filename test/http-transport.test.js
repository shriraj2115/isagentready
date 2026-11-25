import dns from 'node:dns/promises';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchBoundedDocument, fetchCrawlerDocument, isPublicAddress } from '../src/http-transport.js';

test('accepts ordinary globally routed IPv4 and IPv6 addresses', () => {
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700::1111'), true);
});

test('rejects private, reserved, translated, multicast and documentation ranges', () => {
  for (const address of [
    '0.0.0.0', '127.0.0.1', '10.0.1.2', '100.64.1.2', '169.254.169.254',
    '192.0.0.9', '192.0.2.1', '192.88.99.1', '198.18.1.2', '224.0.0.1',
    '::1', '::ffff:8.8.8.8', '64:ff9b::a00:1', 'fc00::1', 'fe80::1',
    '2001:db8::1', '2002::1', '3fff::1',
  ]) assert.equal(isPublicAddress(address), false, address);
});

test('requires affirmative crawler policy before resolving or issuing a request', async () => {
  await assert.rejects(fetchBoundedDocument('https://example.com'), /policy is required/);
  await assert.rejects(fetchBoundedDocument('https://example.com', {
    authorize: async () => false,
  }), /policy declined/);
});

test('validates all answers before connecting', async (t) => {
  t.mock.method(dns, 'lookup', async () => [
    { address: '8.8.8.8', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ]);
  const request = t.mock.method(https, 'request', () => assert.fail('Unexpected request'));
  await assert.rejects(fetchBoundedDocument('https://example.com', {
    authorize: async () => true,
  }), /prohibited address/);
  assert.equal(request.mock.callCount(), 0);
});

test('pins each connection, checks policy again on redirect and caps body size', async (t) => {
  const dnsLookup = t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  const authorized = [];
  t.mock.method(https, 'request', (url, options, onResponse) => {
    options.lookup(url.hostname, { all: true }, (error, addresses) => {
      assert.ifError(error);
      assert.deepEqual(addresses, [{ address: '8.8.8.8', family: 4 }]);
    });
    const request = new EventEmitter();
    request.end = () => {
      const response = Readable.from(url.pathname === '/' ? [] : [Buffer.alloc(256 * 1024 + 1)]);
      response.statusCode = url.pathname === '/' ? 302 : 200;
      response.headers = url.pathname === '/' ? { location: '/page' } : { 'content-type': 'text/html' };
      onResponse(response);
    };
    return request;
  });
  await assert.rejects(fetchBoundedDocument('https://example.com', {
    authorize: async (url) => {
      authorized.push(url);
      return true;
    },
  }), /byte limit/);
  assert.deepEqual(authorized, ['https://example.com/', 'https://example.com/page']);
  assert.equal(dnsLookup.mock.callCount(), 2);
});

test('loads robots through pinned transport and stops before a blocked redirect target', async (t) => {
  t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  const paths = [];
  t.mock.method(https, 'request', (url, options, onResponse) => {
    paths.push(url.pathname);
    assert.equal(options.headers['user-agent'], 'IsAgentReadyBot/0.1');
    const request = new EventEmitter();
    request.end = () => {
      const isRobots = url.pathname === '/robots.txt';
      const response = Readable.from(isRobots
        ? [Buffer.from('User-agent: IsAgentReadyBot\nDisallow: /restricted')]
        : []);
      response.statusCode = isRobots ? 200 : 302;
      response.headers = isRobots ? { 'content-type': 'text/plain' } : { location: '/restricted' };
      onResponse(response);
    };
    return request;
  });
  await assert.rejects(fetchCrawlerDocument('https://example.com/start'), /policy declined/);
  assert.deepEqual(paths, ['/robots.txt', '/start']);
});

test('caps request count for a same-origin redirect loop', async (t) => {
  t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  const request = t.mock.method(https, 'request', (_url, _options, onResponse) => {
    const outgoing = new EventEmitter();
    outgoing.end = () => {
      const response = Readable.from([]);
      response.statusCode = 308;
      response.headers = { location: '/loop' };
      onResponse(response);
    };
    return outgoing;
  });
  await assert.rejects(fetchBoundedDocument('https://example.com/loop', {
    authorize: async () => true,
  }), /Redirect limit exceeded/);
  assert.equal(request.mock.callCount(), 4);
});

test('declines cross-origin redirects before resolving the destination', async (t) => {
  const lookup = t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  const request = t.mock.method(https, 'request', (_url, _options, onResponse) => {
    const outgoing = new EventEmitter();
    outgoing.end = () => {
      const response = Readable.from([]);
      response.statusCode = 302;
      response.headers = { location: 'https://other.com/' };
      onResponse(response);
    };
    return outgoing;
  });
  await assert.rejects(fetchBoundedDocument('https://example.com/', {
    authorize: async () => true,
  }), /Cross-origin redirect declined/);
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(request.mock.callCount(), 1);
});
