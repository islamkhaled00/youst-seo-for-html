/**
 * Configuration validation. Production refuses to start on an insecure setup —
 * a running-but-unsafe server is worse than a server that does not start.
 */
export function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const cfg = {
    isProd,
    port: Number(env.YOUST_PORT || 4757),
    host: env.YOUST_HOST || '127.0.0.1',
    siteDir: env.YOUST_SITE || '',
    dataDir: env.YOUST_DATA || './youst-data',
    storage: env.YOUST_STORAGE || 'json',          // json | sqlite | postgres URL
    identity: env.YOUST_IDENTITY || 'auto',        // auto | json | postgres
    setupToken: env.YOUST_SETUP_TOKEN || '',
    multiInstance: env.YOUST_MULTI_INSTANCE === '1',
    publicUrl: env.YOUST_PUBLIC_URL || '',
    allowedOrigins: (env.YOUST_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    secureCookies: env.YOUST_SECURE_COOKIES === '1' || isProd,
    trustProxy: env.YOUST_TRUST_PROXY === '1',
    mailConfigured: !!env.YOUST_SMTP_URL,
    allowPrivateFetch: env.YOUST_ALLOW_PRIVATE === '1',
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

  if (!cfg.publicUrl) problems.push('YOUST_PUBLIC_URL مطلوب في الإنتاج (https://…)');
  else if (!/^https:\/\//.test(cfg.publicUrl)) problems.push('YOUST_PUBLIC_URL يجب أن يكون https');
  if (!cfg.allowedOrigins.length) problems.push('YOUST_ALLOWED_ORIGINS مطلوب (origins مفصولة بفاصلة)');
  if (cfg.allowedOrigins.includes('*')) problems.push('CORS بـ* غير مسموح في الإنتاج');
  if (!cfg.secureCookies) problems.push('ملفات الارتباط يجب أن تكون Secure في الإنتاج');
  if (cfg.multiInstance && cfg.storageKind === 'json') problems.push('JSON backend غير مدعوم لتشغيل متعدد النسخ — استخدم postgres');
  if (cfg.multiInstance && cfg.storageKind === 'sqlite') problems.push('SQLite غير مدعوم لتشغيل متعدد النسخ — استخدم postgres');
  if (cfg.allowPrivateFetch) problems.push('YOUST_ALLOW_PRIVATE=1 يجب ألا يُستخدم في الإنتاج');
  if (cfg.multiInstance && cfg.identityKind !== 'postgres') {
    problems.push('الوضع متعدد النسخ يتطلب YOUST_IDENTITY=postgres — تخزين الهوية في JSON غير مدعوم');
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
