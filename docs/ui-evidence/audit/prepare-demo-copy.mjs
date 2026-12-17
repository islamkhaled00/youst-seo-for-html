#!/usr/bin/env node
/**
 * Prepare the throwaway demo COPY the Website SEO Audit screenshots are taken against.
 *
 *   node docs/ui-evidence/audit/prepare-demo-copy.mjs <dataDir> [--force]
 *
 * The base is a copy of the owner's demo installation (`E:/youst-demo/data` → the directory you
 * pass in). That copy holds 7 stored pages on 2 websites, and all 7 are analysed, so it exercises
 * exactly one audit class. This script adds four real records on the same website so the other
 * classes have a page to point at:
 *
 *   /wholesale/              no stored analysis            → class "not analysed"
 *   /draft-2027/             robots: noindex, follow       → class "critical technical"
 *   /legacy-catalogue/       stored JSON-LD that the engine validator rejects → "critical technical"
 *   /food-grade-containers/  a strong page                  → proves whether the good band is reachable
 *
 * Nothing is invented: every record is written through the product's own store
 * (`@rankmadar/store` → `put()`), and every analysis is produced by the product's own engine
 * (`packages/rankmadar-core/src/lib/independent-analysis.mjs` → `analyzeIndependent()`), the same
 * function `POST /api/v1/websites/:id/pages/:pid/analysis` calls. The analysis object is stored in
 * exactly the shape the demo records already use, so `GET …/technical` renders it unchanged.
 *
 * The class "assessment unavailable" is left empty on purpose: producing it would mean writing a
 * record whose analysis has no numeric score, i.e. fabricating storage state. The screen's empty
 * state for that class is captured instead.
 */
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..', '..')

const dataDir = process.argv[2]
const force = process.argv.includes('--force')
if (!dataDir) {
  console.error('usage: node docs/ui-evidence/audit/prepare-demo-copy.mjs <dataDir> [--force]')
  process.exit(2)
}

const load = (relative) => import(pathToFileURL(path.join(root, relative)).href)
const { openStore } = await load('packages/rankmadar-store/src/index.mjs')
const { analyzeIndependent } = await load('packages/rankmadar-core/src/lib/independent-analysis.mjs')

const WEBSITE_ID = process.env.E3_WEBSITE_ID || 'web_iNoEzTBVYD3b' // madeinegyptgate.com in the demo
const store = await openStore(path.join(dataDir, 'seo'))

if (!force) {
  const existing = Object.values(store.state.pages).filter((r) => String(r.id).startsWith('e3-'))
  if (existing.length) {
    console.error(
      'the copy already carries ' + existing.length + ' e3-* records; rerun with --force to replace them'
    )
    process.exit(1)
  }
}

const EN_LONG = [
  'Food-grade containers leave our Alexandria plant in sealed lots, each lot numbered, weighed and sampled before it is packed.',
  'Bottlers across Europe receive the certificate for every batch, and the same certificate travels with the goods to the port.',
  'Because the resin is dried in line, wall thickness stays within a tenth of a millimetre across a full production run.',
  'Our mould shop rebuilds worn inserts on site, so a container spec does not drift between one order and the next.',
  'Every pallet is photographed before loading, and the photograph is filed against the lot number in the customer portal.',
]

/** The stored shape the demo records already use — the output of the engine's own analysis. */
async function analysisFor({ content, title, description, slug, keyphrase, headings, lang }) {
  const out = await analyzeIndependent({
    content,
    title,
    description,
    slug,
    keyphrase,
    keyphrases: [],
    headings,
    lang,
    permalink: 'https://madeinegyptgate.com' + (slug ? '/' + slug + '/' : '/'),
  })
  return {
    engine: out.engine,
    seo: out.seo,
    readability: out.readability,
    scores: out.scores,
    scoring: out.scoring,
    language: out.language,
    at: new Date().toISOString(),
  }
}

const records = []

/* 1 — a stored page with no analysis at all: the audit must say "not analysed", not "0". */
records.push({
  id: 'e3-unanalysed',
  websiteId: WEBSITE_ID,
  url: '/wholesale/',
  contentType: 'page',
  slug: 'wholesale',
  locale: 'en',
  status: 'published',
  title: 'Wholesale packaging for bottlers',
  description: 'Wholesale PET containers and closures for bottlers, priced per pallet with shipping quoted from Alexandria.',
  keyphrase: 'wholesale packaging',
  content: EN_LONG.join('\n\n'),
})

/* 2 — robots noindex on the record: the audit's "critical technical" class. */
{
  const content = EN_LONG.join('\n\n')
  const title = 'Catalogue 2027 draft | Nile Plastics'
  const description = 'Internal draft of the 2027 catalogue, kept out of the index until the pricing pages are signed off.'
  const headings = ['# Catalogue 2027 draft', '## Containers', '## Closures']
  records.push({
    id: 'e3-noindex',
    websiteId: WEBSITE_ID,
    url: '/draft-2027/',
    contentType: 'page',
    slug: 'draft-2027',
    locale: 'en',
    status: 'draft',
    robots: 'noindex, follow',
    title,
    description,
    keyphrase: 'catalogue 2027',
    headings,
    content,
    analysis: await analysisFor({ content, title, description, slug: 'draft-2027', keyphrase: 'catalogue 2027', headings, lang: 'en' }),
  })
}

/* 3 — a stored JSON-LD block that misses an @type's required properties: critical again, via the validator. */
{
  const content = EN_LONG.join('\n\n')
  const title = 'Legacy catalogue | Nile Plastics'
  const description = 'The 2019 catalogue, kept online for old links, with PackagingSpecification data pulled from the old CMS.'
  const headings = ['# Legacy catalogue']
  records.push({
    id: 'e3-schema',
    websiteId: WEBSITE_ID,
    url: '/legacy-catalogue/',
    contentType: 'page',
    slug: 'legacy-catalogue',
    locale: 'en',
    status: 'published',
    title,
    description,
    keyphrase: 'legacy catalogue',
    headings,
    content,
    schema: { '@context': 'https://schema.org', '@type': 'Article' },
    analysis: await analysisFor({ content, title, description, slug: 'legacy-catalogue', keyphrase: 'legacy catalogue', headings, lang: 'en' }),
  })
}

/* 4 — a page written the way the product asks for: short varied sentences, one H1, the keyphrase
       in the title, description, heading and opening paragraph, and 300 words of real detail. */
{
  const content = [
    '# Food grade containers for European bottlers',
    'Nile Plastics moulds food grade containers for bottlers who need a certificate with every lot.',
    'The resin is virgin PET.',
    'It is dried in line before the screw, and each batch is sampled before the pallet is wrapped.',
    'Every container carries a lot number on its label.',
    'The certificate for that lot is filed against the same number in the customer portal.',
    'Wall thickness holds within a tenth of a millimetre across a full run.',
    'That is possible because the resin is dried in line rather than in a separate hopper.',
    'Our mould shop rebuilds worn inserts on site.',
    'A container specification therefore does not drift between one order and the next.',
    'Pallets are photographed before loading.',
    'The photograph is filed against the lot number, so a buyer can see the pallet that was actually shipped.',
    'European bottlers receive the certificate with the goods at the port.',
    'Buyers can pull the whole history of a lot from the portal in a few clicks.',
    'We ship from Alexandria to bottlers in Greece, Italy and Spain every week.',
    'Each shipment leaves with a packing list that matches the lot numbers on the pallets.',
    'The plant has run the same resin lot trace since 2004.',
    'Food grade containers are inspected twice.',
    'First after moulding, then again after packing.',
    'Any container that fails inspection is pulled before the pallet is closed.',
    'A bottler can trace a single container back to the resin batch it came from.',
    'Closures and liners are matched to the container neck in the same run.',
    'That keeps a cap from a 2024 order fitting a container moulded this week.',
    'Samples of every lot are kept for eighteen months.',
    'If a buyer reports a fault, the sample is pulled and tested against the complaint.',
  ].join('\n\n')
  const title = 'Food grade containers | Nile Plastics'
  const description =
    'Food grade containers moulded from virgin PET, with a lot certificate for every pallet shipped from Alexandria to European bottlers.'
  const headings = ['# Food grade containers for European bottlers']
  records.push({
    id: 'e3-strong',
    websiteId: WEBSITE_ID,
    url: '/food-grade-containers/',
    contentType: 'page',
    slug: 'food-grade-containers',
    locale: 'en',
    status: 'published',
    title,
    description,
    keyphrase: 'food grade containers',
    headings,
    content,
    analysis: await analysisFor({
      content,
      title,
      description,
      slug: 'food-grade-containers',
      keyphrase: 'food grade containers',
      headings,
      lang: 'en',
    }),
  })
}

for (const record of records) {
  await store.put(record, { actor: 'e3-demo-copy' })
  const stored = store.get(record.id)
  const scores = stored && stored.analysis ? stored.analysis.scores : null
  console.log(
    'wrote ' + record.id.padEnd(16) + (scores ? 'seo=' + scores.seo + ' readability=' + scores.readability : 'no analysis')
  )
}

const total = Object.values(store.state.pages).filter((r) => r.websiteId === WEBSITE_ID).length
console.log('pages on ' + WEBSITE_ID + ': ' + total)
if (store.close) store.close()
