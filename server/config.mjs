/**
 * Configuration validation. Production refuses to start on an insecure setup —
 * a running-but-unsafe server is worse than a server that does not start.
 *
 * Every variable is read through `envGet`, so RANKMADAR_* is canonical and the old YOUST_*
 * name is still honoured (with a one-time deprecation warning). The default data directory
 * adopts an existing `./youst-data` instead of starting empty — see @rankmadar/brand.
 */
import { envGet, dataDirFor, DATA_DIR, DATA_DIR_LEGACY } from '@rankmadar/brand';

/** `./rankmadar-data`, unless an existing legacy `./youst-data` is the only one on disk. */
function defaultDataDir() {
  const { legacy } = dataDirFor('.');
  return './' + (legacy ? DATA_DIR_LEGACY : DATA_DIR);
}

export function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const read = (name) => envGet(name, env);
  const cfg = {
    isProd,
    port: Number(read('PORT') || 4757),
    host: read('HOST') || '127.0.0.1',
    siteDir: read('SITE') || '',
    dataDir: read('DATA') || defaultDataDir(),
    storage: read('STORAGE') || 'json',          // json | sqlite | postgres URL
    identity: read('IDENTITY') || 'auto',        // auto | json | postgres
    setupToken: read('SETUP_TOKEN') || '',
    multiInstance: read('MULTI_INSTANCE') === '1',
    publicUrl: read('PUBLIC_URL') || '',
    allowedOrigins: (read('ALLOWED_ORIGINS') || '').split(',').map((s) => s.trim()).filter(Boolean),
    secureCookies: read('SECURE_COOKIES') === '1' || isProd,
    trustProxy: read('TRUST_PROXY') === '1',
    mailConfigured: !!read('SMTP_URL'),
    allowPrivateFetch: read('ALLOW_PRIVATE') === '1',
  };
  cfg.storageKind = /^postgres/.test(cfg.storage) ? 'postgres' : (/\.db$/.test(cfg.storage) ? 'sqlite' : 'json');
  cfg.production = isProd;
  cfg.identityKind = cfg.identity === 'auto' ? (cfg.storageKind === 'postgres' ? 'postgres' : 'json') : cfg.identity;
  cfg.problems = validate(cfg);
  return cfg;
}

export function validate(cfg) {
  const problems = [];
  if (!cfg.isProd) return problems;

  if (!cfg.publicUrl) problems.push('RANKMADAR_PUBLIC_URL مطلوب في الإنتاج (https://…)');
  else if (!/^https:\/\//.test(cfg.publicUrl)) problems.push('RANKMADAR_PUBLIC_URL يجب أن يكون https');
  if (!cfg.allowedOrigins.length) problems.push('RANKMADAR_ALLOWED_ORIGINS مطلوب (origins مفصولة بفاصلة)');
  if (cfg.allowedOrigins.includes('*')) problems.push('CORS بـ* غير مسموح في الإنتاج');
  if (!cfg.secureCookies) problems.push('ملفات الارتباط يجب أن تكون Secure في الإنتاج');
  if (cfg.multiInstance && cfg.storageKind === 'json') problems.push('JSON backend غير مدعوم لتشغيل متعدد النسخ — استخدم postgres');
  if (cfg.multiInstance && cfg.storageKind === 'sqlite') problems.push('SQLite غير مدعوم لتشغيل متعدد النسخ — استخدم postgres');
  if (cfg.allowPrivateFetch) problems.push('RANKMADAR_ALLOW_PRIVATE=1 يجب ألا يُستخدم في الإنتاج');
  if (cfg.multiInstance && cfg.identityKind !== 'postgres') {
    problems.push('الوضع متعدد النسخ يتطلب RANKMADAR_IDENTITY=postgres — تخزين الهوية في JSON غير مدعوم');
  }
  return problems;
}

/** Throws (exit 1 in the CLI) when the configuration is unsafe. */
export function assertConfig(cfg) {
  if (cfg.problems.length) {
    const e = new Error('إعدادات غير آمنة:\n - ' + cfg.problems.join('\n - '));
    e.code = 'EINSECURE';
    e.code = 'EINSECURE';
    return e;
  }
  return null;
}

export default { loadConfig, validate, assertConfig };
export { defaultDataDir };
