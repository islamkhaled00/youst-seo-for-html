import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAssertion, loadKey } from '../lib/gsc.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const key = { client_email: 'rankmadar@project.iam.gserviceaccount.com', private_key: pem };

ok('assertion is a three-part JWT with valid RS256 signature', () => {
  const { assertion } = buildAssertion(key);
  const parts = assertion.split('.');
  assert.equal(parts.length, 3);
  const decoded = JSON.parse(Buffer.from(parts[0], 'base64').toString());
  assert.equal(decoded.alg, 'RS256');
  assert.equal(decoded.typ, 'JWT');
  const signed = parts[0] + '.' + parts[1];
  const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  assert.equal(crypto.createVerify('RSA-SHA256').update(signed).verify(publicKey, sig), true, 'signature must verify');
});

ok('claims carry scope, audience and a one-hour expiry', () => {
  const now = () => 1_700_000_000_000;
  const { claims } = buildAssertion(key, { now });
  assert.equal(claims.iss, key.client_email);
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(claims.scope.includes('webmasters.readonly'));
});

ok('a tampered payload no longer verifies', () => {
  const { assertion } = buildAssertion(key);
  const p = assertion.split('.');
  const payload = JSON.parse(Buffer.from(p[1], 'base64').toString());
  payload.scope = payload.scope + ' https://www.googleapis.com/auth/drive';
  const forged = p[0] + '.' + Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = Buffer.from(p[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  assert.equal(crypto.createVerify('RSA-SHA256').update(forged).verify(publicKey, sig), false);
});

ok('loadKey accepts a path to a service-account file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-gsc-'));
  const f = path.join(dir, 'key.json');
  fs.writeFileSync(f, JSON.stringify({ client_email: 'a@b.c', private_key: pem }));
  const k = loadKey(f);
  assert.equal(k.client_email, 'a@b.c');
});

ok('loadKey explains what is missing instead of crashing cryptically', () => {
  assert.throws(() => loadKey(''), /مفتاح/);
  assert.throws(() => loadKey(JSON.stringify({ client_email: 'x' })), /private_key/);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
