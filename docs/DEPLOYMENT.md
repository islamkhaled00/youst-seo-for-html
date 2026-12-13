# DEPLOYMENT

## أوضاع التشغيل الثلاثة (لا تخلط بينها)

| الوضع | التخزين | من يستخدمه | ملاحظات |
|---|---|---|---|
| **1. محلي / مستخدم واحد** | JSON | تطوير، موقع واحد | `NODE_ENV` غير production |
| **2. خادم موقع واحد مستضاف ذاتياً** | SQLite أو JSON | فريق صغير | نسخة واحدة فقط |
| **3. إنتاج متعدد المستخدمين/المواقع** | **PostgreSQL** | عملاء | `YOUST_MULTI_INSTANCE=1` مطلوب |

الخادم **يرفض البدء** في الإنتاج إذا كان التخزين JSON/SQLite مع `YOUST_MULTI_INSTANCE=1` (فحص 23).

## متغيرات البيئة

| المتغير | الوضع | الوصف |
|---|---|---|
| `NODE_ENV` | الكل | `production` يفعّل الفحص الإلزامي |
| `YOUST_PORT` / `YOUST_HOST` | الكل | افتراضي 4757 / 127.0.0.1 |
| `YOUST_DATA` | الكل | مجلد البيانات (هوية + مخزن SEO) |
| `YOUST_STORAGE` | الكل | `json` · `*.db` · `postgres://…` |
| `YOUST_PUBLIC_URL` | إنتاج | `https://…` إلزامي |
| `YOUST_ALLOWED_ORIGINS` | إنتاج | قائمة صريحة، لا `*` |
| `YOUST_TRUST_PROXY` | إنتاج | `1` فقط خلف reverse proxy تتحكم فيه |
| `YOUST_SECURE_COOKIES` | إنتاج | يُفرَض تلقائياً |
| `YOUST_MULTI_INSTANCE` | إنتاج | `1` يمنع JSON/SQLite |
| `YOUST_ALLOW_PRIVATE` | تطوير | يفتح SSRF للشبكة المحلية — **ممنوع في الإنتاج** |
| `YOUST_SMTP_URL` | اختياري | بدونها البريد `unconfigured` |
| `YOUST_PG_POOL` | اختياري | حجم تجمّع اتصالات Postgres |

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
NODE_ENV=production YOUST_PUBLIC_URL=https://seo.example.com \
YOUST_ALLOWED_ORIGINS=https://seo.example.com YOUST_TRUST_PROXY=1 \
YOUST_STORAGE=postgres://… YOUST_MULTI_INSTANCE=1 YOUST_DATA=/srv/youst \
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
      YOUST_STORAGE: postgres://postgres:devpassword@pg:5432/postgres
      YOUST_DATA: /data
    ports: ['4757:4757']
    volumes: ['youst-data:/data']
volumes: { youst-data: {} }
```

## الصحة

- `GET /api/v1/health` — حياة فقط، بلا تفاصيل بنية.
- `GET /api/v1/ready` — نوع التخزين فقط حالياً. فحص اتصال Postgres جاهز في `store.health()` ولم يُوصَل بعد.

## ما ينقص قبل نشر حقيقي

- اتصال `/ready` بـ`health()`.
- ترحيلات مُرقّمة (runner).
- نسخ احتياطي مجدول + اختبار استعادة (BACKUP-RECOVERY).
- RLS + قفل موزّع (TENANT-ISOLATION).
