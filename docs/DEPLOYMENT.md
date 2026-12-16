# DEPLOYMENT

## أوضاع التشغيل الثلاثة (لا تخلط بينها)

| الوضع | التخزين | من يستخدمه | ملاحظات |
|---|---|---|---|
| **1. محلي / مستخدم واحد** | JSON | تطوير، موقع واحد | `NODE_ENV` غير production |
| **2. خادم موقع واحد مستضاف ذاتياً** | SQLite أو JSON | فريق صغير | نسخة واحدة فقط |
| **3. إنتاج متعدد المستخدمين/المواقع** | **PostgreSQL** | عملاء | `RANKMADAR_MULTI_INSTANCE=1` مطلوب |

الخادم **يرفض البدء** في الإنتاج إذا كان التخزين JSON/SQLite مع `RANKMADAR_MULTI_INSTANCE=1` (فحص 23).

## متغيرات البيئة

| المتغير | الوضع | الوصف |
|---|---|---|
| `NODE_ENV` | الكل | `production` يفعّل الفحص الإلزامي |
| `RANKMADAR_PORT` / `RANKMADAR_HOST` | الكل | افتراضي 4757 / 127.0.0.1 |
| `RANKMADAR_DATA` | الكل | مجلد البيانات (هوية + مخزن SEO) |
| `RANKMADAR_STORAGE` | الكل | `json` · `*.db` · `postgres://…` |
| `RANKMADAR_PUBLIC_URL` | إنتاج | `https://…` إلزامي |
| `RANKMADAR_ALLOWED_ORIGINS` | إنتاج | قائمة صريحة، لا `*` |
| `RANKMADAR_TRUST_PROXY` | إنتاج | `1` فقط خلف reverse proxy تتحكم فيه |
| `RANKMADAR_SECURE_COOKIES` | إنتاج | يُفرَض تلقائياً |
| `RANKMADAR_MULTI_INSTANCE` | إنتاج | `1` يمنع JSON/SQLite |
| `RANKMADAR_ALLOW_PRIVATE` | تطوير | يفتح SSRF للشبكة المحلية — **ممنوع في الإنتاج** |
| `RANKMADAR_SMTP_URL` | اختياري | بدونها البريد `unconfigured` |
| `RANKMADAR_PG_POOL` | اختياري | حجم تجمّع اتصالات Postgres |

## 1. تشغيل محلي

```bash
npm install
node server/m2.mjs                       # http://127.0.0.1:4757
curl -s localhost:4757/api/v1/health
```

التهيئة الأولى (مرة واحدة، عبر API — لا بيانات افتراضية):

```bash
curl -s -X POST localhost:4757/api/v1/auth/setup -H 'content-type: application/json' \
  -d '{"email":"owner@example.com","password":"…","orgName":"Org","website":{"name":"Site","baseUrl":"https://site"}}'
```

## 2. إنتاج خلف reverse proxy

```nginx
server {
  listen 443 ssl http2;
  server_name seo.example.com;
  location / {
    proxy_pass http://127.0.0.1:4757;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
}
```

ثم:

```bash
NODE_ENV=production RANKMADAR_PUBLIC_URL=https://seo.example.com \
RANKMADAR_ALLOWED_ORIGINS=https://seo.example.com RANKMADAR_TRUST_PROXY=1 \
RANKMADAR_STORAGE=postgres://… RANKMADAR_MULTI_INSTANCE=1 RANKMADAR_DATA=/srv/rankmadar \
node server/m2.mjs
```

## 3. Docker Compose (تطوير)

```yaml
services:
  pg:
    image: postgres:16-alpine
    environment: { POSTGRES_PASSWORD: devpassword }
    ports: ['5432:5432']
  youst:
    build: .
    depends_on: [pg]
    environment:
      RANKMADAR_STORAGE: postgres://postgres:devpassword@pg:5432/postgres
      RANKMADAR_DATA: /data
    ports: ['4757:4757']
    volumes: ['rankmadar-data:/data']
volumes: { rankmadar-data: {} }
```

## الصحة

- `GET /healthz` و`GET /api/v1/health` — حياة فقط، بلا تفاصيل بنية.
- `GET /api/v1/ready` (و`/readyz`) — يستدعي فعلياً `identity.health()` و`store.health()` بمهلة 2 ثانية، ويعيد
  `storage` (`json`/`sqlite`/`postgres`) و`checks`، و503 عند فشل أي فحص.
- حالة الترحيل (schema state) ليست داخل العملية: يقرأها `tools/release/ready.mjs` من المخزن مباشرة
  (انظر §4 أدناه).

## 4. نشر حزمة الإصدار (M11 / S19)

### 4.1 ما يُنشَر

```bash
node tools/release/build.mjs          # → release/dist/*.tgz + release/MANIFEST.json + release/CHECKSUMS.txt
cd release && sha256sum -c CHECKSUMS.txt && cd ..
node tools/release/verify-install.mjs --manifest release/MANIFEST.json
```

`MANIFEST.json` يسجل لكل حزمة الاسم والحجم و`sha256` وبصمة ملف WASM. **التوقيع ما زال PENDING**: لا يوجد
مفتاح توقيع في هذه البيئة، ولم تُختَرع أي توقيع. ملفات `release/dist/*.tgz` غير مُتتبَّعة في git
(`*.tgz` في `.gitignore`) — تُبنى ولا تُنشَر.

### 4.2 systemd

```ini
# /etc/systemd/system/rankmadar.service
[Unit]
Description=RankMadar SEO server
After=network.target postgresql.service

[Service]
Type=simple
User=rankmadar
Group=rankmadar
WorkingDirectory=/srv/rankmadar
EnvironmentFile=/etc/rankmadar/rankmadar.env      # 0600 root:root — never in the repository
ExecStart=/usr/bin/node /srv/rankmadar/server/m2.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=/var/lib/rankmadar

[Install]
WantedBy=multi-user.target
```

### 4.3 reverse proxy + HTTPS (نموذج مُختبر يدوياً على المنطق نفسه)

```nginx
# /etc/nginx/conf.d/rankmadar.conf
upstream rankmadar { server 127.0.0.1:4757; keepalive 16; }

server {                                    # 80 → 443 فقط
  listen 80;
  server_name seo.example.com;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  http2 on;
  server_name seo.example.com;

  ssl_certificate     /etc/letsencrypt/live/seo.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/seo.example.com/privkey.pem;
  ssl_protocols       TLSv1.2 TLSv1.3;
  ssl_session_cache   shared:SSL:10m;
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

  client_max_body_size 4m;                  # a page + its analysis payload

  location / {
    proxy_pass         http://rankmadar;
    proxy_http_version 1.1;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_set_header   X-Request-Id      $request_id;
    proxy_read_timeout 30s;
  }

  location = /healthz { proxy_pass http://rankmadar; access_log off; }
}
```

مع:

```
NODE_ENV=production
RANKMADAR_PUBLIC_URL=https://seo.example.com
RANKMADAR_ALLOWED_ORIGINS=https://seo.example.com
RANKMADAR_TRUST_PROXY=1
RANKMADAR_STORAGE=postgres://rankmadar_runtime:…@127.0.0.1:5432/rankmadar
RANKMADAR_IDENTITY=postgres
RANKMADAR_MULTI_INSTANCE=1
```

تحذير: الخادم يرفض البدء في الإنتاج إذا كان `RANKMADAR_PUBLIC_URL` غير https، أو `RANKMADAR_ALLOWED_ORIGINS`
فارغاً أو يحوي `*`، أو كان التخزين JSON/SQLite مع `RANKMADAR_MULTI_INSTANCE=1`، أو `RANKMADAR_ALLOW_PRIVATE=1`.

### 4.4 فحص الجاهزية مع حالة الترحيل

```bash
node tools/release/ready.mjs --store /var/lib/rankmadar --url http://127.0.0.1:4757
# exit 0 = ready · 1 = not ready
# schema.state: current | needs-upgrade | legacy-shape | empty | corrupted | unreachable
```

### 4.5 الأسرار

- كل الإعدادات متغيرات بيئة؛ لا أسرار في المستودع (`.gitignore` يستثني `*.pem` و`*.p8` و`github-app.private-key`).
- `EnvironmentFile` بصلاحيات `0600` مملوك لـ root، والمفتاح الخاص لتطبيق GitHub خارج شجرة المستودع.
- `.rankmadar/env.example` الذي يكتبه المُثبِّت يذكر أسماء المتغيرات فقط، بلا قيم.

### 4.6 المسارات المُختبرة فعلياً مقابل المُقيَّدة بـ CI

| ما تم | الحالة |
|---|---|
| تركيب الحزم من `release/dist` في مشروع npm جديد خارج المستودع | مُنفَّذ (Windows 10، bash/MSYS، Node 24.14) |
| تشغيل المحلل من النسخة المُركَّبة بدون `cargo`/`rustc` على PATH | مُنفَّذ |
| CLI / المُثبِّت / SDK / المحرر من النسخة المُركَّبة | مُنفَّذ |
| JSON + SQLite: تهيئة، ترقية مخزن قديم، نسخ، استعادة في مجلد جديد، rollback، إلغاء تركيب | مُنفَّذ |
| Linux: نفس الأوامر موثّقة كمسار مدعوم | موثّق، لم يُنفَّذ على جهاز Linux هنا |
| PostgreSQL (adapter + `pg_dump`/`pg_restore`) | **مُقيَّد بـ CI** — لا خادم على `127.0.0.1:5432` |
| توقيع الحزم | **PENDING** — بلا مفتاح |
| عيوب معروفة: `@rankmadar/integrations` و`@rankmadar/github` لا يعملان من نسخة مُركَّبة | مسجَّل في `MANIFEST.json` |


## ما ينقص قبل نشر حقيقي

- توقيع الحزم (PENDING: بلا مفتاح في هذه البيئة) + نشرها إلى سجل.
- ترحيلات مُرقّمة (runner) — حالياً الترقية تحدث عند أول كتابة، ويُبلَّغ عنها في `ready.mjs`.
- نسخ احتياطي مجدول على مستوى التشغيل + تدريب استعادة دوري (الآلية والاستعادة مُختبرتان لـ JSON/SQLite).
- PostgreSQL: تنفيذ دورة الحياة كاملة على خادم فعلي (مُقيَّد بـ CI).
- RLS + قفل موزّع (TENANT-ISOLATION).
- إصلاح الاستيرادات النسبية في `@rankmadar/integrations` و`@rankmadar/github` قبل نشرهما كحزم.
