# M7 baseline — measured, not assumed

Branch `m7-parity`, cut from `7976d5c`. This file records what the analyser actually returns
today, so M7 work starts from evidence rather than from the parity spreadsheet.

## What `analyzePage(html, { keyphrase, lang })` returns now

Scores on a representative English product page (keyphrase "PET bottles"): `{ seo: 50,
readability: 100, seoEngine: -742, readabilityEngine: 90 }`.

**SEO checks produced (18):** `introductionKeyword`, `keyphraseLength`, `keyphraseDensity`,
`metaDescriptionKeyword`, `metaDescriptionLength`, `subheadingsKeyword`, `textCompetingLinks`,
`images`, `altTextLength`, `duplicateAltText`, `redundantPhraseInAltText`,
`nonDescriptiveAltText`, `textLength`, `externalLinks`, `keyphraseInSEOTitle`, `internalLinks`,
`slugKeyword`, `singleH1`.

**Premium flags as returned:** `{ keyphraseDistribution: false, textTitle: false,
wordComplexity: false, textAlignment: false, relatedKeyphrases: 0 }`.

## Confirmed gaps found while measuring (M7 work items, in order)

1. **`keyphraseDistribution` is registered but never yields a result.** `engine/entry.js`
   registers it inside a try/catch; the assessment produces no entry and no `notes` error, so
   `premium.keyphraseDistribution` is permanently `false`. Either the class returns null for
   short documents or it is never populated — needs a unit test plus a documented threshold.
2. **`relatedKeyphrases` is a constant 0.** No code path accepts synonyms or additional
   keyphrases, so the Premium-equivalent "related keyphrases" feature does not exist yet. This is
   the largest single feature gap in Group 3.
3. **`textTitle`, `wordComplexity`, `textAlignment`** are hard `false` — no implementation.
4. **Readability** has no Arabic-specific rule set beyond the shared one; the AR list needs
   sentence/paragraph thresholds verified against real Arabic copy.

## Method note

Anything marked VERIFIED in M7 must come from an executed run of `analyzePage` (or the editor),
not from the presence of a class in the engine. This baseline was produced by calling the
analyser directly.
