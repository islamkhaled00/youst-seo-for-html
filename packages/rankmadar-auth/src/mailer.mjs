/**
 * SMTP delivery (WP-C). Nodemailer only; no secrets in logs.
 *
 *   RANKMADAR_SMTP_URL   smtp://user:pass@host:port   (TLS via smtp+tls:// or auto)
 *   RANKMADAR_MAIL_FROM  "RankMadar SEO <no-reply@example.com>"
 *   RANKMADAR_PUBLIC_URL https://app.example.com      (links are built from this)
 *
 * When SMTP is not configured every send reports `configured:false` and the
 * caller must keep email-dependent flows unavailable — no silent success.
 */
import nodemailer from 'nodemailer';
import { envGet } from '@rankmadar/brand';

export function smtpConfigured() { return !!envGet('SMTP_URL'); }

let transport = null;
function getTransport() {
  if (!smtpConfigured()) return null;
  if (!transport) {
    const url = envGet('SMTP_URL');
    transport = nodemailer.createTransport({
      ...parseUrl(url),
      connectionTimeout: Number(envGet('SMTP_TIMEOUT_MS') || 8000),
      greetingTimeout: Number(envGet('SMTP_TIMEOUT_MS') || 8000),
      socketTimeout: Number(envGet('SMTP_TIMEOUT_MS') || 15000),
      pool: false,
    });
  }
  return transport;
}

function parseUrl(url) {
  const u = new URL(url);
  const secure = u.protocol === 'smtps:' || u.searchParams.get('secure') === '1';
  return {
    host: u.hostname,
    port: Number(u.port || (secure ? 465 : 587)),
    secure,
    // STARTTLS only when the deployment asks for it (Mailpit is plaintext)
    requireTLS: !secure && u.searchParams.get('starttls') === '1',
    auth: u.username ? { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } : undefined,
    tls: { rejectUnauthorized: u.searchParams.get('insecure') !== '1' },
  };
}

export function link(pathname, token) {
  const base = String(envGet('PUBLIC_URL') || '').replace(/\/+$/, '');
  if (!base) throw Object.assign(new Error('RANKMADAR_PUBLIC_URL is not configured'), { code: 'ENOPUBLICURL' });
  return base + pathname + '?token=' + encodeURIComponent(token);
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ESC[c]);
const safeHeader = (s) => String(s ?? '').replace(/[\r\n]/g, ' ').slice(0, 200);

const TEMPLATES = {
  invite: {
    ar: (v) => ({
      subject: 'دعوة للانضمام إلى ' + v.app,
      html: `<div dir="rtl"><h2>دعوة</h2><p>تمت دعوتك للانضمام إلى <b>${esc(v.app)}</b> بدور ${esc(v.role)}.</p><p><a href="${esc(v.url)}">قبول الدعوة</a></p><p>تنتهي الدعوة بعد 7 أيام.</p></div>`,
    }),
    en: (v) => ({
      subject: 'You are invited to ' + v.app,
      html: `<div><h2>Invitation</h2><p>You were invited to <b>${esc(v.app)}</b> as ${esc(v.role)}.</p><p><a href="${esc(v.url)}">Accept invitation</a></p><p>This invitation expires in 7 days.</p></div>`,
    }),
  },
  reset: {
    ar: (v) => ({
      subject: 'إعادة تعيين كلمة المرور',
      html: `<div dir="rtl"><h2>إعادة تعيين كلمة المرور</h2><p><a href="${esc(v.url)}">اختر كلمة مرور جديدة</a></p><p>الرابط صالح 30 دقيقة ولمرة واحدة فقط.</p></div>`,
    }),
    en: (v) => ({
      subject: 'Reset your password',
      html: `<div><h2>Reset your password</h2><p><a href="${esc(v.url)}">Choose a new password</a></p><p>This link is valid for 30 minutes and can be used once.</p></div>`,
    }),
  },
  passwordChanged: {
    ar: () => ({ subject: 'تم تغيير كلمة المرور', html: '<div dir="rtl"><p>تم تغيير كلمة مرور حسابك. إن لم تكن أنت، تواصل مع المسؤول فوراً.</p></div>' }),
    en: () => ({ subject: 'Your password was changed', html: '<p>Your account password was changed. If this was not you, contact an administrator immediately.</p>' }),
  },
  mfaChanged: {
    ar: (v) => ({ subject: 'تغيير المصادقة الثنائية', html: `<div dir="rtl"><p>تم ${v.enabled ? 'تفعيل' : 'تعطيل'} المصادقة الثنائية على حسابك.</p></div>` }),
    en: (v) => ({ subject: 'Two-factor authentication changed', html: `<p>Two-factor authentication was ${v.enabled ? 'enabled' : 'disabled'} on your account.</p>` }),
  },
};

export async function compose(kind, lang, vars) {
  const t = TEMPLATES[kind];
  if (!t) throw new Error('unknown template ' + kind);
  const build = t[lang === 'ar' ? 'ar' : 'en'];
  const out = build(vars);
  return { subject: safeHeader(out.subject), html: out.html };
}

/**
 * @returns {ok:boolean, configured:boolean, messageId?:string, error?:string}
 * Never throws for delivery problems and never includes credentials.
 */
export async function sendMail({ to, kind, lang = 'ar', vars = {} }) {
  const tx = getTransport();
  if (!tx) return { ok: false, configured: false, error: 'SMTP_NOT_CONFIGURED' };
  const email = String(to || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, configured: true, error: 'BAD_RECIPIENT' };
  try {
    const { subject, html } = await compose(kind, lang, vars);
    const info = await tx.sendMail({
      from: envGet('MAIL_FROM') || 'no-reply@localhost',
      to: email,
      subject,
      html,
      text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    });
    return { ok: true, configured: true, messageId: info.messageId };
  } catch (e) {
    // keep the error class only — never echo the SMTP URL or credentials
    return { ok: false, configured: true, error: e.code || e.name || 'DELIVERY_FAILED' };
  }
}

export async function closeMailer() { if (transport) { transport.close(); transport = null; } }
