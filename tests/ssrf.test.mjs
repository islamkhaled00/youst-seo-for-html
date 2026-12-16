import assert from 'node:assert/strict';
import http from 'node:http';
import { assertSafeUrl, fetchPage, isPrivateAddress } from '../packages/rankmadar-core/src/lib/fetch-page.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };
const okAsync = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const rejects = async (p, code, label) => {
  try { await p; } catch (e) { assert.equal(e.code, code, label + ' → ' + e.code + ' (' + e.message + ')'); return; }
  throw new Error(label + ' should have been rejected');
};

/* ---------- classification (pure, no network) ---------- */
ok('loopback / private / link-local / metadata are classified as private', () => {
  for (const ip of ['127.0.0.1', '127.255.0.9', '10.1.2.3', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '203.0.114.9', '2606:4700:4700::1111']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

/* ---------- URL policy ---------- */
await okAsync('http(s) only — file://, gopher:// and data: are refused', async () => {
  await rejects(assertSafeUrl('file:///etc/passwd'), 'EPROTO', 'file://');
  await rejects(assertSafeUrl('gopher://x/'), 'EPROTO', 'gopher://');
  await rejects(assertSafeUrl('data:text/html,hi'), 'EPROTO', 'data:');
});

await okAsync('literal private targets are blocked', async () => {
  await rejects(assertSafeUrl('http://127.0.0.1/'), 'EBLOCKED', '127.0.0.1');
  await rejects(assertSafeUrl('http://10.0.0.5/admin'), 'EBLOCKED', '10.0.0.5');
  await rejects(assertSafeUrl('http://192.168.0.10/'), 'EBLOCKED', '192.168.0.10');
  await rejects(assertSafeUrl('http://[::1]:8080/'), 'EBLOCKED', '[::1]');
  await rejects(assertSafeUrl('http://[::ffff:127.0.0.1]/'), 'EBLOCKED', '::ffff:127.0.0.1');
});

await okAsync('cloud metadata endpoints are blocked, even with allowPrivate', async () => {
  await rejects(assertSafeUrl('http://169.254.169.254/latest/meta-data/'), 'EBLOCKED', 'AWS/GCP IMDS');
  await rejects(assertSafeUrl('http://metadata.google.internal/'), 'EBLOCKED', 'GCP name');
  await rejects(assertSafeUrl('http://100.100.100.200/'), 'EBLOCKED', 'Alibaba IMDS');
  await rejects(assertSafeUrl('http://metadata.google.internal/', { allowPrivate: true }), 'EBLOCKED', 'GCP name + allowPrivate');
});

await okAsync('a hostname that resolves to loopback is blocked (DNS rebinding)', async () => {
  await rejects(assertSafeUrl('http://localhost:9/'), 'EBLOCKED', 'localhost');
});

/* ---------- transport ---------- */
const server = http.createServer((req, res) => {
  if (req.url === '/ok') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end('<html><head><title>صفحة محلية</title><meta name="description" content="وصف"></head><body><h1>اختبار</h1></body></html>');
  }
  if (req.url === '/to-imds') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
  if (req.url === '/to-file') { res.writeHead(302, { location: 'file:///etc/passwd' }); return res.end(); }
  if (req.url === '/big') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('x'.repeat(2 * 1024 * 1024)); }
  if (req.url === '/slow') { return; } // never answers
  res.writeHead(404); res.end('nope');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

await okAsync('the same local URL is refused by default and allowed only with allowPrivate', async () => {
  await rejects(fetchPage(base + '/ok'), 'EBLOCKED', 'default policy');
  const r = await fetchPage(base + '/ok', { allowPrivate: true });
  assert.equal(r.status, 200);
  assert.ok(r.html.includes('صفحة محلية'));
});

await okAsync('redirects are re-validated on every hop (IMDS via 302 is blocked)', async () => {
  await rejects(fetchPage(base + '/to-imds', { allowPrivate: true }), 'EBLOCKED', 'hop 2 → 169.254.169.254');
});

await okAsync('redirect to a non-http protocol is blocked', async () => {
  await rejects(fetchPage(base + '/to-file', { allowPrivate: true }), 'EPROTO', 'hop 2 → file://');
});

await okAsync('response size limit aborts the body', async () => {
  const r = await fetchPage(base + '/big', { allowPrivate: true, maxBytes: 1000 });
  assert.equal(r.truncated, true);
  assert.ok(r.bytes <= 1000, 'bytes ' + r.bytes);
});

await okAsync('request timeout is enforced', async () => {
  const t0 = Date.now();
  await rejects(fetchPage(base + '/slow', { allowPrivate: true, timeout: 300 }), 'ETIMEDOUT', 'slow endpoint');
  assert.ok(Date.now() - t0 < 3000, 'finished in ' + (Date.now() - t0) + 'ms');
});

await new Promise((r) => server.close(r));

console.log('\nALL ' + n + ' CHECKS PASSED');
