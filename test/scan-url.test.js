import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeScanUrl } from '../src/scan-url.js';

test('normalizes names and omits client-only fragments', () => {
  assert.equal(normalizeScanUrl('HTTPS://EXAMPLE.COM:443/report?q=1#part'), 'https://example.com/report?q=1');
  assert.equal(normalizeScanUrl('https://bücher.de/'), 'https://xn--bcher-kva.de/');
});

test('rejects credentials, nonstandard ports, special names and ambiguous syntax', () => {
  const inputs = [
    'file:///etc/passwd', '//example.com', 'http://@example.com', 'http://a:b@example.com',
    'https://example.com:80', 'http://localhost', 'http://server.internal',
    'http://a..com', 'http://example.com.', 'https://%65xample.com',
    'https://example.com\\x', 'https://example.com/\nx', 'https://example.com/' + 'x'.repeat(2048),
  ];
  for (const input of inputs) assert.throws(() => normalizeScanUrl(input), TypeError);
});

test('rejects IP literals including alternate URL spellings', () => {
  for (const host of ['127.0.0.1', '2130706433', '0x7f000001', '127.1', '[::1]', '[::ffff:127.0.0.1]', '8.8.8.8']) {
    assert.throws(() => normalizeScanUrl('http://' + host), TypeError);
  }
});
