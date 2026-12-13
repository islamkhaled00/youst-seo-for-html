/**
 * JSON-LD as a real <script type="application/ld+json"> element.
 *
 * A `metadata.other['application/ld+json']` entry is emitted by Next as a <meta>, which is
 * NOT valid structured data. Structured data must be a script element, and it must be
 * serialized so that content cannot close the tag it lives in.
 */

const DANGEROUS = [
  [/</g, '\\u003c'],          // a `</script>` inside a string value must not close the tag
  [/>/g, '\\u003e'],
  [/&/g, '\\u0026'],          // stays valid inside HTML and inside JSON
  [/\u2028/g, '\\u2028'],     // line/paragraph separators break older JS parsers
  [/\u2029/g, '\\u2029'],
];

/** JSON that is safe to inline in HTML: no `<`, no comment opener, no raw separators. */
export function serializeJsonLd(value) {
  const json = JSON.stringify(value === undefined ? null : value);
  return DANGEROUS.reduce((acc, [re, to]) => acc.replace(re, to), json)
    .replace(/<!--/g, '\\u003c!--');
}

/** The element itself, or '' when there is nothing to emit (never invent markup). */
export function jsonLdScript(resolvedOrSchema) {
  const schema = resolvedOrSchema && resolvedOrSchema.schema !== undefined
    ? resolvedOrSchema.schema
    : resolvedOrSchema;
  if (!schema) return '';
  return '<script type="application/ld+json">' + serializeJsonLd(schema) + '</script>';
}

/** Props for React without dangerouslySetInnerHTML: the string is the element's text. */
export function jsonLdText(resolvedOrSchema) {
  const schema = resolvedOrSchema && resolvedOrSchema.schema !== undefined
    ? resolvedOrSchema.schema
    : resolvedOrSchema;
  return schema ? serializeJsonLd(schema) : '';
}
