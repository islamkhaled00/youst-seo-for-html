/**
 * Copy for the Redirects section in Arabic and English.
 *
 * These keys live beside the feature (not in `src/i18n/messages.ts`) so this workstream adds no
 * shared file that another session is editing at the same time. Same rules as the app dictionary:
 * flat keys, a missing key renders its own name, `{name}` is interpolated.
 */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  'redirects.subtitle':
    'What this product actually stores about redirects, what its API answers today, and the exact capability it would need before a rule could be written.',
  'redirects.endpoint': 'GET /api/v1/redirects',
  'redirects.sitesNone': 'No website is readable for this account, so there is nothing to read here.',
  'redirects.routeTitle': 'Redirect rules',
  'redirects.notImplemented': 'Not implemented in this API',
  'redirects.notImplementedBody':
    'The product declares GET and POST /redirects as unsupported. server/api-v1.mjs registers both as an explicit 501 stub that returns no data and takes no website id, docs/API.md lists them as unsupported, and tests/m6-row18.test.mjs classifies them as unimplemented. No rule is read here, and none can be written from this screen.',
  'redirects.routeAnswer': 'The route answered HTTP {status} · {code}',
  'redirects.requestId': 'request id',
  'redirects.answered':
    'This server answered HTTP {status} for /redirects. This screen still renders no rule data: a rule list would have to be read from a real store and verified against a write path first.',
  'redirects.refused': 'The route did not answer 501 — the request itself failed.',
  'redirects.recheck': 'Ask again',
  'redirects.existsTitle': 'What the product does implement',
  'redirects.existsSingleSite':
    'Single-site preview server (server/serve.mjs): GET|POST /__youst/api/redirects reads the site\'s _redirects file, appends a rule, refuses a duplicate source with 409 and a loop or an over-long chain with 422, and keeps _redirects.bak. That server is the single-site plugin surface; the multi-site API this dashboard talks to answers 501 for /redirects.',
  'redirects.existsSuggestions':
    'packages/youst-store: redirectSuggestions() derives suggested redirects from the URLs a rebuild made obsolete. Only the `youst pages` CLI scan calls it, and no HTTP route exposes it.',
  'redirects.existsCrawl':
    'cli/crawl.mjs records redirect chains and broken responses into reports/crawl.json — a crawl artefact, not an editable rule.',
  'redirects.existsPermissions':
    'The identity model already defines the permissions redirect.read and redirect.manage (packages/youst-auth/src/permissions.mjs). No api-v1 route gates on them yet.',
  'redirects.missingTitle': 'What this dashboard would need',
  'redirects.missingRoute':
    'A tenant-scoped resource: GET and POST /api/v1/websites/:id/redirects, gated on redirect.read and redirect.manage, with a website id on every rule.',
  'redirects.missingStore':
    'A place to keep rules per website: the JSON and SQL stores have no redirect collection or table. historicalUrls is a page\'s own list of former URLs, not a rule.',
  'redirects.missingApply':
    'An apply path: something that actually answers the 301, 302 or 410, and a change-log entry for every write — serve.mjs copies _redirects.bak, and there is no equivalent here.',
  'redirects.missingValidation':
    'Rule validation scoped to a website: source must start with /, no self-redirect, no duplicate source, no loop, no chain longer than three — the checks serve.mjs already performs for one site.',
  'redirects.inventoryTitle': 'Prior URLs recorded on page records',
  'redirects.inventoryBody':
    'A prior URL is not a redirect. The record keeps the URL a page had before its own URL changed (packages/youst-store/src/base-store.mjs → historicalUrls). Nothing stored says where an old URL resolves, and the API holds no rule that sends it anywhere — so no destination, status code or match pattern is shown, because none exists.',
  'redirects.pagesRead': 'Pages read',
  'redirects.pagesReadHint': 'from GET /api/v1/websites/:id/links',
  'redirects.pagesWithHistory': 'Pages keeping a prior URL',
  'redirects.pagesWithHistoryHint': 'their record keeps historicalUrls',
  'redirects.priorUrls': 'Prior URLs listed',
  'redirects.priorUrlsHint': 'read from each page record',
  'redirects.page': 'Page',
  'redirects.kept': 'kept URL',
  'redirects.none': 'none recorded',
  'redirects.notOpened': 'not opened',
  'redirects.openFailed': 'the record could not be read',
  'redirects.capNote':
    'Only the first {n} pages keeping a prior URL were opened; {rest} more are not fetched, so their URLs are not claimed here.',
  'redirects.empty': 'No stored page keeps a prior URL',
  'redirects.emptyBody':
    'Every record answered historicalUrls: [] — no page has been renamed since it was stored. This list fills only when a page\'s own URL changes; nothing is invented to fill it.',
  'redirects.loading': 'Reading the stored records…',
  'redirects.loadingRecords': 'Opening page records…',
  'redirects.ledgerFailed':
    'The links endpoint this inventory depends on did not answer, so the page count and the prior URLs are unknown.',
  'redirects.source': 'Sources',
  'redirects.definitionNote':
    'This screen adds no redirect engine and no second source of truth: it reports one route\'s declared answer and two existing read endpoints.',
}

const ar = {
  'redirects.subtitle':
    'ما يخزّنه هذا المنتج فعلاً بخصوص إعادة التوجيه، وما تجيبه واجهته اليوم، والقدرة المحددة التي يحتاجها قبل أن تُكتب قاعدة واحدة.',
  'redirects.endpoint': 'GET /api/v1/redirects',
  'redirects.sitesNone': 'لا يوجد موقع متاح لهذا الحساب، لذا لا شيء يُقرأ هنا.',
  'redirects.routeTitle': 'قواعد إعادة التوجيه',
  'redirects.notImplemented': 'غير منفّذة في هذه الواجهة',
  'redirects.notImplementedBody':
    'المنتج يعلن أن GET وPOST على /redirects غير مدعومتين. الملف server/api-v1.mjs يسجّل المسارين كهيكل صريح يعيد 501 بلا بيانات ودون معرّف موقع، وملف docs/API.md يدرجهما في «غير مدعوم»، والاختبار tests/m6-row18.test.mjs يصنّفهما غير منفّذين. لا قاعدة تُقرأ هنا، ولا يمكن كتابة قاعدة من هذه الشاشة.',
  'redirects.routeAnswer': 'أعاد المسار HTTP {status} · {code}',
  'redirects.requestId': 'معرّف الطلب',
  'redirects.answered':
    'أعاد هذا الخادم HTTP {status} على /redirects. الشاشة لا تعرض بيانات قواعد مع ذلك: قراءة قائمة قواعد تحتاج مخزناً حقيقياً ومسار كتابة مُتحقَّقاً أولاً.',
  'redirects.refused': 'لم يُجب المسار بـ 501 — الطلب نفسه فشل.',
  'redirects.recheck': 'اسأل مرة أخرى',
  'redirects.existsTitle': 'ما ينفّذه المنتج فعلاً',
  'redirects.existsSingleSite':
    'سيرفر المعاينة أحادي الموقع (server/serve.mjs): GET|POST على /__youst/api/redirects يقرأ ملف _redirects للموقع ويضيف قاعدة، ويرفض المصدر المكرر بـ 409 والحلقة أو السلسلة الطويلة بـ 422، ويحفظ _redirects.bak. ذلك السيرفر يخصّ واجهة الإضافة أحادية الموقع، أما واجهة المواقع المتعددة التي تتحدث إليها هذه اللوحة فتعيد 501 على /redirects.',
  'redirects.existsSuggestions':
    'الحزمة packages/youst-store: الدالة redirectSuggestions() تشتق تحويلات مقترحة من الروابط التي صارت قديمة بعد إعادة البناء. لا يستدعيها إلا فحص `youst pages` في سطر الأوامر، ولا مسار HTTP يعرضها.',
  'redirects.existsCrawl':
    'الملف cli/crawl.mjs يسجّل سلاسل التحويلات والاستجابات المكسورة في reports/crawl.json — ناتج زحف، لا قاعدة قابلة للتحرير.',
  'redirects.existsPermissions':
    'نموذج الهوية يعرّف أصلاً الصلاحيتين redirect.read و redirect.manage (packages/youst-auth/src/permissions.mjs). لا مسار في api-v1 يتحقق منهما بعد.',
  'redirects.missingTitle': 'ما تحتاجه هذه اللوحة',
  'redirects.missingRoute':
    'مورد محدود النطاق: GET وPOST على /api/v1/websites/:id/redirects، محكوم بالصلاحيتين redirect.read و redirect.manage، ومعرّف الموقع على كل قاعدة.',
  'redirects.missingStore':
    'مكان لحفظ القواعد لكل موقع: مخازن JSON وSQL لا تحتوي مجموعة أو جدولاً للتحويلات. historicalUrls قائمة الروابط السابقة للصفحة نفسها، وليست قاعدة.',
  'redirects.missingApply':
    'مسار تطبيق: جهة تُجيب فعلاً بـ 301 أو 302 أو 410، وسطر في سجل التغييرات لكل كتابة — serve.mjs ينسخ _redirects.bak، ولا مقابل لذلك هنا.',
  'redirects.missingValidation':
    'تحقّق من القواعد في نطاق موقع: المصدر يبدأ بـ /، ولا تحويل إلى النفس، ولا مصدر مكرر، ولا حلقة، ولا سلسلة أطول من ثلاث — وهي الفحوص التي ينفّذها serve.mjs لموقع واحد.',
  'redirects.inventoryTitle': 'روابط سابقة محفوظة في سجلات الصفحات',
  'redirects.inventoryBody':
    'الرابط السابق ليس تحويلاً. السجل يحتفظ بالرابط الذي كانت عليه الصفحة قبل تغيّر رابطها (packages/youst-store/src/base-store.mjs → historicalUrls). لا شيء مخزّن يقول إلى أين يؤدي الرابط القديم، ولا قاعدة في الواجهة ترسله إلى مكان ما — لذا لا يُعرض هدف ولا رمز حالة ولا نمط مطابقة، لأن لا شيء من ذلك موجود.',
  'redirects.pagesRead': 'صفحات مقروءة',
  'redirects.pagesReadHint': 'من GET /api/v1/websites/:id/links',
  'redirects.pagesWithHistory': 'صفحات تحتفظ برابط سابق',
  'redirects.pagesWithHistoryHint': 'سجلها يحتفظ بـ historicalUrls',
  'redirects.priorUrls': 'روابط سابقة معروضة',
  'redirects.priorUrlsHint': 'مقروءة من سجل كل صفحة',
  'redirects.page': 'الصفحة',
  'redirects.kept': 'رابط محفوظ',
  'redirects.none': 'لا شيء محفوظ',
  'redirects.notOpened': 'لم يُفتح',
  'redirects.openFailed': 'تعذّرت قراءة السجل',
  'redirects.capNote':
    'فُتحت أول {n} صفحات تحتفظ برابط سابق فقط؛ {rest} أخرى لم تُقرأ، فلا تُنسب إليها روابط هنا.',
  'redirects.empty': 'لا سجل صفحة يحتفظ برابط سابق',
  'redirects.emptyBody':
    'كل السجلات أجابت historicalUrls: [] — لم تُعد تسمية أي صفحة بعد حفظها. هذه القائمة تمتلئ فقط حين يتغيّر رابط الصفحة نفسها، ولا شيء يُختلق لملئها.',
  'redirects.loading': 'جارٍ قراءة السجلات المخزّنة…',
  'redirects.loadingRecords': 'جارٍ فتح سجلات الصفحات…',
  'redirects.ledgerFailed':
    'مسار الروابط الذي يعتمد عليه هذا الجرد لم يُجب، لذا عدد الصفحات والروابط السابقة غير معروف.',
  'redirects.source': 'المصادر',
  'redirects.definitionNote':
    'هذه الشاشة لا تضيف محرّك تحويلات ولا مصدر حقيقة ثانياً: إنها تنقل جواب مسار واحد معلن، وتقرأ مسارين موجودين للقراءة فقط.',
}

const dictionaries = { en, ar }

export type RedirectsKey = keyof typeof en

/** The section translator. Same shape as `t()` from `@/i18n`, scoped to this section. */
export function useRedirectsT() {
  const { lang } = useI18n()
  return useCallback(
    (key: RedirectsKey, vars?: Record<string, string | number>) => {
      const raw = dictionaries[lang][key] ?? key
      if (!vars) return raw
      return Object.entries(vars).reduce(
        (out, [name, value]) => out.split('{' + name + '}').join(String(value)),
        raw
      )
    },
    [lang]
  )
}
