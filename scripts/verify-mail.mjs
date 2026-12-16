#!/usr/bin/env node
/**
 * SMTP acceptance against Mailpit (WP-C).
 *   RANKMADAR_SMTP_URL=smtp://127.0.0.1:1025 RANKMADAR_MAIL_FROM=… RANKMADAR_PUBLIC_URL=https://app.example.com \
 *   MAILPIT_URL=http://127.0.0.1:8025 node scripts/verify-mail.mjs
 * Exit 0 pass · 1 fail · 3 not configured.
 */
import assert from 'node:assert/strict';

const mailpit = process.env.MAILPIT_URL || 'http://127.0.0.1:8025';
if (!process.env.RANKMADAR_SMTP_URL) { console.log('SKIPPED — no RANKMADAR_SMTP_URL'); process.exit(3); }
process.env.RANKMADAR_PUBLIC_URL = process.env.RANKMADAR_PUBLIC_URL || 'https://app.example.com';

const { sendMail, link, smtpConfigured, closeMailer } = await import('../packages/rankmadar-auth/src/mailer.mjs');
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const list = async () => (await (await fetch(mailpit + '/api/v1/messages?limit=50')).json()).messages || [];
const clear = async () => { await fetch(mailpit + '/api/v1/messages', { method: 'DELETE' }); };

await ok('SMTP is reported as configured', async () => { assert.equal(smtpConfigured(), true); });

await clear();
const inviteUrl = link('/accept-invite', 'tok_inv_123');
const resetUrl = link('/reset-password', 'tok_rst_456');

await ok('an Arabic invitation is delivered to the right recipient', async () => {
  const r = await sendMail({ to: 'invitee@example.test', kind: 'invite', lang: 'ar', vars: { app: 'RankMadar SEO', role: 'editor', url: inviteUrl } });
  assert.equal(r.ok, true, JSON.stringify(r));
  const msgs = await list();
  const m = msgs.find((x) => x.To.some((t) => t.Address === 'invitee@example.test'));
  assert.ok(m, 'message not received');
  assert.match(m.Subject, /دعوة/);
});

await ok('an English invitation is delivered with an app link (not the request Host)', async () => {
  await sendMail({ to: 'invitee-en@example.test', kind: 'invite', lang: 'en', vars: { app: 'RankMadar SEO', role: 'editor', url: inviteUrl } });
  const m = (await list()).find((x) => x.To.some((t) => t.Address === 'invitee-en@example.test'));
  assert.ok(m && /invited/i.test(m.Subject));
  const full = await (await fetch(mailpit + '/api/v1/message/' + m.ID)).json();
  assert.match(full.HTML, /https:\/\/app\.example\.com\/accept-invite\?token=tok_inv_123/);
});

await ok('a password reset mail carries a single-use link', async () => {
  await sendMail({ to: 'reset@example.test', kind: 'reset', lang: 'en', vars: { url: resetUrl } });
  const m = (await list()).find((x) => x.To.some((t) => t.Address === 'reset@example.test'));
  assert.ok(m && /Reset your password/.test(m.Subject));
  const full = await (await fetch(mailpit + '/api/v1/message/' + m.ID)).json();
  assert.match(full.HTML, /token=tok_rst_456/);
});

await ok('security notifications are delivered in both languages', async () => {
  await sendMail({ to: 'notify@example.test', kind: 'passwordChanged', lang: 'ar' });
  await sendMail({ to: 'notify@example.test', kind: 'mfaChanged', lang: 'en', vars: { enabled: true } });
  const mine = (await list()).filter((x) => x.To.some((t) => t.Address === 'notify@example.test'));
  assert.ok(mine.length >= 2, 'expected two notifications, saw ' + mine.length);
});

await ok('header injection through the recipient is refused', async () => {
  const r = await sendMail({ to: 'a@example.test\r\nBcc: evil@example.test', kind: 'reset', vars: { url: resetUrl } });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'BAD_RECIPIENT');
});

await ok('a dead SMTP endpoint reports failure without throwing', async () => {
  const saved = process.env.RANKMADAR_SMTP_URL;
  process.env.RANKMADAR_SMTP_URL = 'smtp://127.0.0.1:1';
  const { sendMail: fresh } = await import('../packages/rankmadar-auth/src/mailer.mjs?v=2');
  const r = await fresh({ to: 'x@example.test', kind: 'reset', vars: { url: resetUrl } });
  assert.equal(r.ok, false);
  assert.equal(r.configured, true);
  assert.equal(typeof r.error, 'string');
  process.env.RANKMADAR_SMTP_URL = saved;
});

await ok('with SMTP disabled nothing pretends to be sent', async () => {
  const saved = process.env.RANKMADAR_SMTP_URL;
  delete process.env.RANKMADAR_SMTP_URL;
  const { sendMail: off } = await import('../packages/rankmadar-auth/src/mailer.mjs?v=3');
  const r = await off({ to: 'x@example.test', kind: 'reset', vars: { url: resetUrl } });
  assert.deepEqual({ ok: r.ok, configured: r.configured }, { ok: false, configured: false });
  process.env.RANKMADAR_SMTP_URL = saved;
});

await closeMailer();
console.log('\nALL ' + n + ' SMTP CHECKS PASSED');
