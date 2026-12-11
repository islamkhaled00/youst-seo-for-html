/**
 * Arabic layer for the Yoast assessment texts.
 *
 * Provenance: written for this tool (glossary below), NOT Yoast's official Arabic translation.
 * The engine's English output stays untouched; this module only renders Arabic on top of it.
 *
 * Structure of an assessment text: `<a href='…' target='_blank'>Label</a>: Message`
 * - `labels` translates the anchor text of the check name;
 * - `rules` translate the message, in order, first match wins; `$n` are the original captures
 *   so numbers, keyphrases and help URLs survive verbatim.
 */
const labels = {
  'Alt text length': 'طول النص البديل',
  'Competing links': 'روابط منافسة',
  'Consecutive sentences': 'جمل متتالية',
  'Duplicate alt text': 'نص بديل مكرر',
  'Images': 'الصور',
  'Internal links': 'الروابط الداخلية',
  'Keyphrase density': 'كثافة العبارة',
  'Keyphrase distribution': 'توزيع العبارة',
  'Keyphrase in SEO title': 'العبارة في عنوان SEO',
  'Keyphrase in introduction': 'العبارة في المقدمة',
  'Keyphrase in meta description': 'العبارة في الوصف الوصفي',
  'Keyphrase in slug': 'العبارة في الرابط',
  'Keyphrase in subheading': 'العبارة في العنوان الفرعي',
  'Keyphrase length': 'طول العبارة',
  'Meta description length': 'طول الوصف الوصفي',
  'Outbound links': 'الروابط الخارجية',
  'Paragraph length': 'طول الفقرة',
  'Passive voice': 'المبني للمجهول',
  'Redundant phrase in alt text': 'عبارة زائدة في النص البديل',
  'Sentence length': 'طول الجملة',
  'Single title': 'عنوان H1 واحد',
  'Subheading distribution': 'توزيع العناوين الفرعية',
  'Text length': 'طول النص',
  'Title': 'عنوان الصفحة',
  'Transition words': 'أدوات الربط',
  'Word complexity': 'تعقيد الكلمات',
};

const rules = [
  // ---- link texts (CTA) — numbers are captured so "shorter than 40 characters" works ----
  [/^Consider making the alt text shorter than (\d+) characters$/, 'فكّر في تقصير النص البديل إلى أقل من $1 حرفاً'],
  [/^Consider making the alt text longer than (\d+) characters$/, 'فكّر في إطالة النص البديل إلى أكثر من $1 حرفاً'],
  // ---- plain (link-less) variants ----
  [/^Use more keyphrases or synonyms in your H(\d+) and H(\d+) subheadings!$/,
    'استخدم العبارة أو مرادفاتها في عناوين H$1 وH$2!'],
  // ---- neutral praise ----
  [/^Well done!$/, 'أحسنت!'],
  [/^Good job!$/, 'عمل جيد!'],
  [/^Great job!$/, 'عمل رائع!'],
  [/^Great!$/, 'ممتاز!'],

  // ---- keyphrase in SEO title ----
  [/^The exact match of the focus keyphrase appears at the beginning of the SEO title\. Good job!$/,
    'العبارة المفتاحية مطابقة تماماً وتظهر في بداية عنوان SEO. عمل جيد!'],
  [/^The exact match of the focus keyphrase appears in the SEO title, but not at the beginning\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'العبارة المفتاحية مطابقة تماماً لكنها ليست في بداية عنوان SEO. $1$2$3.'],
  [/^Not all the words from your keyphrase "([\s\S]*?)" appear in the SEO title\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'ليست كل كلمات عبارتك «$1» موجودة في عنوان SEO. $2$3$4.'],
  [/^Does not contain the exact match\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'لا يحتوي على مطابقة تامة للعبارة. $1$2$3.'],
  [/^(<a[^>]*>)Please create an SEO title(<\/a>)\.?$/,
    '$1أنشئ عنوان SEO للصفحة$2.'],

  // ---- keyphrase length ----
  [/^The keyphrase contains (\d+) content words\. That's more than the recommended maximum of (\d+) content words\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'عبارة التركيز تحتوي $1 كلمات مفتاحية، وهذا أكثر من الحد الأقصى الموصى به ($2). $3$4$5!'],
  [/^The keyphrase is too long\. It can be a maximum of (\d+) characters\.$/,
    'عبارة التركيز طويلة جداً؛ الحد الأقصى $1 حرفاً.'],

  // ---- keyphrase density ----
  [/^The keyphrase was found (\d+) times?\. This is great!$/,
    'وُجدت العبارة $1 مرة. هذا ممتاز!'],
  [/^The keyphrase was found (\d+) times?\. That's less than the recommended minimum of (\d+) times? for a text of this length\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'وُجدت العبارة $1 مرة، وهذا أقل من الحد الأدنى الموصى به ($2) لنص بهذا الطول. $3$4$5!'],
  [/^The keyphrase was found (\d+) times?\. That's (way )?more than the recommended maximum of (\d+) times? for a text of this length\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'وُجدت العبارة $1 مرة، وهذا أكثر بكثير من الحد الأقصى الموصى به ($3) لنص بهذا الطول. $4$5$6!'],
  [/^(<a[^>]*>)($|No focus keyphrase was set[^<]*)(<\/a>)?/,
    '$1$2$3'],

  // ---- keyphrase distribution ----
  [/^The keyphrase has not been used throughout the text yet\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'لم تُستخدم العبارة في كل أجزاء النص بعد. $1$2$3.'],
  [/^The keyphrase is distributed unevenly across the text\. Try to spread it more evenly\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'توزيع العبارة غير متوازن على النص؛ وزّعها بشكل أكثر انتظاماً. $1$2$3.'],

  // ---- introduction ----
  [/^Your keyphrase or its synonyms do not appear in the first paragraph\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'عبارة التركيز أو مرادفاتها لا تظهر في الفقرة الأولى. $1$2$3.'],
  [/^Your keyphrase or its synonyms appear in the first paragraph of the copy, but not within the first sentence\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'العبارة أو مرادفاتها موجودة في الفقرة الأولى لكن ليس في الجملة الأولى. $1$2$3.'],

  // ---- subheading ----
  [/^Use more keyphrases or synonyms in your H(\d+) and H(\d+) subheadings(<\/a>)!$/,
    'استخدم العبارة أو مرادفاتها في عناوين H$1 وH$2$3!'],
  [/^You are not using any higher-level subheadings containing the keyphrase or its synonyms, but your text is short enough and probably doesn't need them\.$/,
    'لا تستخدم عناوين فرعية عليا تحتوي العبارة أو مرادفاتها، لكن نصك قصير بما يكفي وليس بحاجة إليها.'],
  [/^You are not using any subheadings, but your text is short enough and probably doesn't need them\.$/,
    'لا تستخدم أي عناوين فرعية، لكن نصك قصير بما يكفي وليس بحاجة إليها.'],

  // ---- meta description ----
  [/^Keyphrase or synonym appear in the meta description\. Well done!$/,
    'العبارة أو مرادفها موجود في الوصف الوصفي. أحسنت!'],
  [/^The meta description has been specified, but it does not contain the keyphrase\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'الوصف الوصفي موجود لكنه لا يحتوي عبارة التركيز. $1$2$3!'],
  [/^(<a[^>]*>)Please add both a keyphrase and a meta description containing the keyphrase(<\/a>)\.?$/,
    '$1أضف عبارة تركيز ووصفاً وصفياً يحتويها$2.'],
  [/^The meta description is too short \(under (\d+) characters\)\. Up to (\d+) characters are available\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'الوصف الوصفي قصير (أقل من $1 حرفاً)، والمتاح حتى $2 حرفاً. $3$4$5!'],
  [/^The meta description is over (\d+) characters\. To ensure the entire description will be visible,\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'الوصف الوصفي يتجاوز $1 حرفاً. لكي يظهر كاملاً $2$3$4!'],
  [/^No meta description has been specified\. Search engines will display copy from the page instead\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'لا يوجد وصف وصفي؛ ستنتقي محركات البحث نصاً من الصفحة بدلاً منه. $1$2$3!'],

  // ---- slug ----
  [/^(<a[^>]*>)Please add both a keyphrase and a slug containing the keyphrase(<\/a>)\.?$/,
    '$1أضف عبارة تركيز ورابطاً يحتويها$2.'],
  [/^\(Part of\) your keyphrase does not appear in the slug\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '(جزء من) عبارة التركيز لا يظهر في الرابط. $1$2$3.'],

  // ---- links ----
  [/^There are both nofollowed and normal internal links on this page\. Good job!$/,
    'توجد روابط داخلية عادية وأخرى nofollow في الصفحة. عمل جيد!'],
  [/^There are both nofollowed and normal outbound links on this page\. Good job!$/,
    'توجد روابط خارجية عادية وأخرى nofollow في الصفحة. عمل جيد!'],
  [/^You have enough internal links\. Good job!$/,
    'لديك عدد كافٍ من الروابط الداخلية. عمل جيد!'],
  [/^No internal links appear in this page,\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'لا توجد روابط داخلية في الصفحة، $1$2$3!'],
  [/^No internal links appear in this page\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!?$/,
    'لا توجد روابط داخلية في الصفحة $1$2$3!'],
  [/^No outbound links appear in this page\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'لا توجد روابط خارجية في الصفحة. $1$2$3!'],
  [/^All outbound links on this page are nofollowed\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'كل الروابط الخارجية في الصفحة nofollow. $1$2$3.'],
  [/^There are no links which use your keyphrase or synonym as their anchor text\. Nice!$/,
    'لا توجد روابط تستخدم عبارة التركيز أو مرادفها كنص رابط. جيد!'],
  [/^You have a link which uses your keyphrase or synonym as its anchor text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'لديك رابط يستخدم عبارة التركيز أو مرادفها كنص رابط. $1$2$3!'],
  [/^You have (\d+) links which use your keyphrase or synonym as their anchor text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'لديك $1 روابط تستخدم عبارة التركيز أو مرادفها كنص رابط. $2$3$4!'],

  // ---- images ----
  [/^No images appear on this page\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'لا توجد صور في الصفحة. $1$2$3!'],
  [/^Good job!$/i, 'عمل جيد!'],

  // ---- text length ----
  [/^The text contains (\d+) words\. Good job!$/,
    'النص يحتوي $1 كلمة. عمل جيد!'],
  [/^The text contains (\d+) words\. This is far below the recommended minimum of (\d+) words\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'النص يحتوي $1 كلمة، وهذا أقل بكثير من الحد الأدنى الموصى به ($2 كلمة). $3$4$5.'],
  [/^The text contains (\d+) words\. This is slightly below the recommended minimum of (\d+) words\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'النص يحتوي $1 كلمة، وهذا أقل قليلاً من الحد الأدنى الموصى به ($2 كلمة). $3$4$5.'],

  // ---- readability basics ----
  [/^There are no paragraphs that are too long\. Great job!$/, 'لا توجد فقرات طويلة أكثر من اللازم. عمل رائع!'],
  [/^(\d+) of the paragraphs contains more than the recommended maximum number of words \((\d+)\)\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    '$1 من الفقرات تتجاوز الحد الأقصى الموصى به ($2 كلمة). $3$4$5!'],
  [/^(\d+) of the paragraphs contain more than the recommended maximum number of words \((\d+)\)\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    '$1 من الفقرات تتجاوز الحد الأقصى الموصى به ($2 كلمة). $3$4$5!'],
  [/^(\d+(?:\.\d+)?)% of the sentences contain (?:more than )?(\d+) words, which is (?:more than|less than) the recommended (?:maximum|minimum) of (\d+(?:\.\d+)?)%\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    '$1% من الجمل تحتوي أكثر من $2 كلمة، وهذا يتجاوز الموصى به ($3%). $4$5$6!'],
  [/^There are no repetitive sentence beginnings\. That's great!$/, 'لا توجد بدايات جمل متكررة. هذا ممتاز!'],
  [/^The text contains (\d+) consecutive sentences starting with the same word\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'النص يحتوي $1 جمل متتالية تبدأ بالكلمة نفسها. $2$3$4!'],
  [/^You are not using too much passive voice\. That's great!$/, 'أنت لا تستخدم المبني للمجهول أكثر من اللازم. هذا ممتاز!'],
  [/^(\d+(?:\.\d+)?)% of the sentences contain passive voice, which is more than the recommended maximum of (\d+(?:\.\d+)?)%\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)[.!]?$/,
    '$1% من الجمل مبنية للمجهول، وهذا يتجاوز الحد الأقصى الموصى به ($2%). $3$4$5.'],
  [/^You are not using any transition words, but your text is short enough and probably doesn't need them\.$/,
    'لا تستخدم أدوات ربط، لكن نصك قصير بما يكفي وليس بحاجة إليها.'],
  [/^Only (\d+(?:\.\d+)?)% of the sentences contain transition words, which is not enough\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1% فقط من الجمل تحتوي أدوات ربط، وهذا غير كافٍ. $2$3$4.'],
  [/^Well done!$/, 'أحسنت!'],
  [/^You are not using too many complex words, which makes your text easy to read\. Good job!$/,
    'لا تستخدم كلمات معقّدة كثيرة، وهذا يجعل نصك سهل القراءة. عمل جيد!'],
  [/^(\d+(?:\.\d+)?)% of the words in your text are considered complex\. That's more than the recommended maximum\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1% من كلمات النص تُعدّ معقّدة، وهذا يتجاوز الحد الموصى به. $2$3$4.'],

  // ---- title ----
  [/^Your page has a title\. Well done!$/, 'صفحتك تحتوي عنواناً. أحسنت!'],
  [/^Your page does not have a title yet\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'صفحتك بلا عنوان حتى الآن. $1$2$3!'],
  [/^Your page has multiple H1 headings\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    'صفحتك تحتوي أكثر من عنوان H1. $1$2$3.'],
  [/^You don't have multiple H(\d+) headings, well done!$/,
    'لا تحتوي صفحتك أكثر من عنوان H$1 واحد. أحسنت!'],

  // ---- alt text family ----
  [/^(\d+) of your images don't have unique alt text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك لا تحتوي نصاً بديلاً فريداً. $2$3$4.'],
  [/^(\d+) of your images has alt text with a phrase like "([\s\S]*?)" or similar\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك تحتوي نصاً بديلاً بعبارة مثل «$2» أو ما يشبهها. $3$4$5.'],
  [/^(\d+) of your images have alt text with a phrase like "([\s\S]*?)" or similar\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك تحتوي نصاً بديلاً بعبارة مثل «$2» أو ما يشبهها. $3$4$5.'],
  [/^(\d+) of your images has very long alt text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك نصها البديل طويل جداً. $2$3$4.'],
  [/^(\d+) of your images has very short alt text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك نصها البديل قصير جداً. $2$3$4.'],
  [/^(\d+) of your images have very short alt text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك نصها البديل قصير جداً. $2$3$4.'],
  [/^(\d+) of your images have very long alt text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك نصها البديل طويل جداً. $2$3$4.'],
  [/^(\d+) sections? of your text (?:is|are) longer than the recommended number of words \((\d+)\) and (?:is|are) not separated by any subheadings?\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من أقسام النص أطول من الحد الموصى به ($2 كلمة) وبلا عناوين فرعية تفصله. $3$4$5.'],
  [/^The text contains (\d+) instances where (\d+) or more consecutive sentences start with the same word\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)!$/,
    'النص يحتوي $1 مواضع تبدأ فيها $2 جمل متتالية أو أكثر بالكلمة نفسها. $3$4$5!'],
  [/^(\d+) of your images has no alt text\.\s*(<a[^>]*>)([\s\S]*?)(<\/a>)\.?$/,
    '$1 من صورك بلا نص بديل. $2$3$4.'],
];

const cta = {
  'Add some': 'أضف بعضها',
  'Use more keyphrases or synonyms in your H2 and H3 subheadings': 'استخدم العبارة أو مرادفاتها في عناوين H2 وH3',
  'Add some normal links': 'أضف روابط عادية',
  'Add more content': 'أضف محتوى أكثر',
  'Fix that': 'صحّح ذلك',
  'Use the space': 'استفد من المساحة',
  'Use more of them': 'استخدم المزيد منها',
  'Make it shorter': 'اختصرها',
  'Focus on your keyphrase': 'ركّز على عبارة التركيز',
  'Try to mix things up': 'نوّع الصياغة',
  'Try to shorten the sentences': 'اختصر الجمل',
  'Make sure the topic is clear immediately': 'اجعل الموضوع واضحاً من البداية',
  'Please create an SEO title': 'أنشئ عنوان SEO',
  'Give each image its own alt text': 'اجعل لكل صورة نصاً بديلاً خاصاً بها',
  'Please add both a keyphrase and a slug containing the keyphrase': 'أضف عبارة تركيز ورابطاً يحتويها',
  'Please add both a keyphrase and a meta description containing the keyphrase': 'أضف عبارة تركيز ووصفاً وصفياً يحتويها',
  'Try to write the exact match of your keyphrase in the SEO title and put it at the beginning of the title': 'اكتب مطابقة تامة لعبارة التركيز في عنوان SEO وضعها في بداية العنوان',
  'For the best SEO results write the exact match of your keyphrase in the SEO title, and put the keyphrase at the beginning of the title': 'لأفضل نتيجة في SEO اكتب مطابقة تامة لعبارة التركيز في عنوان SEO وضعها في بداية العنوان',
  'you should reduce the length': 'قلّل الطول',
  "Remove it as screen readers already announce that it's an image. You may keep phrases that describe the type of image (e.g. “photograph”, “illustration”, “screenshot”) if the type is worth pointing out":
    'احذفها لأن قارئات الشاشة تعلن أصلاً أنها صورة. يمكنك الإبقاء على عبارات تصف نوع الصورة (مثل «صورة فوتوغرافية»، «رسم توضيحي»، «لقطة شاشة») إن كان النوع يستحق الذكر',
  'Add a metadescription to your post for the best internal linking suggestions.': 'أضف وصفاً وصفياً لصفحتك لأفضل اقتراحات ربط داخلي.',
  'Add a title and a metadescription to your post for the best internal linking suggestions.': 'أضف عنواناً ووصفاً وصفياً لصفحتك لأفضل اقتراحات ربط داخلي.',
  'Add a title to your post for the best internal linking suggestions.': 'أضف عنواناً لصفحتك لأفضل اقتراحات ربط داخلي.',
  'make sure to add some': 'احرص على إضافة بعضها',
  'Add some alt text': 'أضف نصاً بديلاً',
  'Add images': 'أضف صوراً',
  'Try to use fewer complex words': 'حاول استخدام كلمات أقل تعقيداً',
  'Learn more about the keyphrase distribution': 'اعرف المزيد عن توزيع العبارة',
  'Read this article': 'اقرأ هذا المقال',
  'Add a keyphrase': 'أضف عبارة تركيز',
  'Add subheadings to improve readability': 'أضف عناوين فرعية لتحسين القراءة',
  'Try to use their active counterparts': 'حاول استخدام صيغة المبني للمعلوم',
};

const hints = {
  introductionKeyword: 'اجعل عبارة التركيز (أو مرادفها) تظهر في أول جملة أو أول فقرة من المحتوى، لا في منتصفه.',
  keyphraseLength: 'اختصر عبارة التركيز إلى كلمتين إلى أربع كلمات مفتاحية؛ العبارات الطويلة تُشتّت المطابقة.',
  keyphraseDensity: 'كرّر العبارة بنسبة طبيعية: مرة أو مرتين لكل 100 كلمة، واستخدم ضمائر ومرادفات بدل التكرار الحرفي.',
  metaDescriptionKeyword: 'أضف عبارة التركيز مرة واحدة في الوصف الوصفي، طبيعياً وفي أول نصفه إن أمكن.',
  metaDescriptionLength: 'اكتب الوصف بين 120 و156 حرفاً: جملة عن المحتوى وجملة عن الفائدة أو الإجراء المطلوب.',
  subheadingsKeyword: 'أضف العبارة أو مرادفها في واحد على الأقل من عناوين H2/H3، وليس في العنوان الرئيسي فقط.',
  textCompetingLinks: 'لا تجعل نص رابط داخلي مطابقاً لعبارة التركيز إن كان يقود إلى صفحة أخرى تنافس هذه الصفحة؛ استخدم نصاً وصفياً.',
  images: 'أضف صورة واحدة على الأقل (ويفضّل 3) تشرح المحتوى، مع نص بديل وصفي لكل صورة.',
  altTextLength: 'اجعل النص البديل بين 10 و200 حرف: وصف موجز لما تُظهره الصورة فعلاً.',
  duplicateAltText: 'اكتب نصاً بديلاً مختلفاً لكل صورة؛ لا تنسخ نفس النص على عدة صور.',
  redundantPhraseInAltText: 'احذف عبارات مثل «صورة لـ» أو «Image of» من النص البديل؛ قارئات الشاشة تعلن نوع العنصر أصلاً.',
  nonDescriptiveAltText: 'استبدل النص البديل العام («صورة»، «logo») بوصف حقيقي لمحتوى الصورة.',
  keyphraseStuffingInAltText: 'لا تكرّر عبارة التركيز في نصوص الصور البديلة؛ اكتب وصفاً لكل صورة على حدة.',
  textLength: 'زد المحتوى إلى 300 كلمة على الأقل: فقرة تعريف، تفاصيل، أسئلة شائعة، أو جدول مواصفات.',
  externalLinks: 'أضف رابطين خارجيين موثوقين على الأقل (مصدر رسمي، معيار، جهة حكومية) مع نص رابط وصفي.',
  keyphraseInSEOTitle: 'اكتب العبارة بمطابقة تامة في بداية عنوان SEO، ودون حشوها في بقية العنوان.',
  internalLinks: 'أضف 3 روابط داخلية على الأقل إلى صفحات ذات صلة (دليل، تصنيف، صفحة خدمة) بنصوص وصفية.',
  titleWidth: 'قلّل طول عنوان SEO ليظهر كاملاً في نتائج البحث (أقل من 600 بكسل تقريباً).',
  slugKeyword: 'اجعل الرابط يحتوي كلمة من عبارة التركيز (بالإنجليزية أو الترجمة اللاتينية) بدل الأرقام أو الكلمات العامة.',
  functionWordsInKeyphrase: 'احذف كلمات الوصل (في، من، على…) من العبارة المفتاحية؛ اترك الكلمات الدلالية فقط.',
  singleH1: 'استخدم عنوان H1 واحداً في الصفحة، واستخدم H2/H3 للأقسام الفرعية.',
  keyphraseDistribution: 'وزّع العبارة على كل أقسام النص (بداية، وسط، نهاية) بدل تركيزها في فقرة واحدة.',
  textTitleAssessment: 'أضف عنواناً ظاهراً للصفحة (H1) يصف المحتوى فعلاً، ولا تكتفِ بعنوان SEO.',
  subheadingsTooLong: 'اقسم النص الطويل بعناوين H2 كل 300 كلمة تقريباً ليتنقّل القارئ بسهولة.',
  textParagraphTooLong: 'اختصر الفقرات إلى 150 كلمة أو أقل؛ فقرة واحدة لكل فكرة.',
  textSentenceLength: 'اختصر الجمل الطويلة إلى 20 كلمة أو أقل، واقسمها إلى جملتين عند اللزوم.',
  textTransitionWords: 'استخدم أدوات ربط عربية (ومع ذلك، كما أن، لذلك، بينما، على سبيل المثال) في بداية الجمل.',
  passiveVoice: 'اكتب بصيغة المبني للمعلوم: «المصنع ينتج الكابلات» بدل «تُنتَج الكابلات من المصنع».',
  textPresence: 'أضف محتوى نصياً حقيقياً للصفحة؛ الصفحة بلا نص لا يمكن تحليلها.',
  sentenceBeginnings: 'نوّع بدايات الجمل؛ لا تبدأ أكثر من جملتين متتاليتين بالكلمة نفسها.',
  wordComplexity: 'استبدل الكلمات المعقّدة بكلمات أبسط أو اشرحها بين قوسين.',
  textAlignment: 'لا تجعل الفقرات أو العناوين الطويلة في وسط الصفحة؛ استخدم محاذاة يمين (في العربية) لقراءة أسهل.',
};

module.exports = { labels, cta, rules, hints, source: 'own-glossary', locale: 'ar' };
