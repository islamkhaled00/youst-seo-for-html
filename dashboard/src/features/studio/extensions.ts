/**
 * The studio's Tiptap schema and the two pure helpers that surround it.
 *
 * Everything here is bundled locally by Vite: `@tiptap/react`, `starter-kit`, `link`, `image`,
 * `table`, `placeholder` and `character-count` are real dependencies of the dashboard package. No
 * CDN, no cloud service, no second editor.
 *
 * The only node this file adds is `figure` + `figcaption`, because the sanitise allowlist in
 * docs/STUDIO-CONTRACTS.md §1 names `figure`/`figcaption` and the stock image node cannot carry a
 * caption. Alignment lives in `data-align` on the figure, matching what the allowlist permits.
 */
import { mergeAttributes, Node } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import Placeholder from '@tiptap/extension-placeholder'
import CharacterCount from '@tiptap/extension-character-count'

export type FigureAlign = 'start' | 'center' | 'end'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    figure: {
      /** Insert `<figure data-align><img><figcaption>` in one command. */
      setFigure: (attrs: { src: string; alt?: string; title?: string; caption?: string; align?: FigureAlign }) => ReturnType
    }
  }
}

export const Figcaption = Node.create({
  name: 'figcaption',
  content: 'inline*',
  parseHTML: () => [{ tag: 'figcaption' }],
  renderHTML: ({ HTMLAttributes }) => ['figcaption', mergeAttributes(HTMLAttributes), 0],
})

export const Figure = Node.create({
  name: 'figure',
  group: 'block',
  content: 'image figcaption',
  isolating: true,
  addAttributes: () => ({
    align: {
      default: 'center',
      parseHTML: (element) => element.getAttribute('data-align') || 'center',
      renderHTML: (attributes) => ({ 'data-align': attributes.align || 'center' }),
    },
  }),
  parseHTML: () => [{ tag: 'figure' }],
  renderHTML: ({ HTMLAttributes }) => ['figure', mergeAttributes(HTMLAttributes), 0],
  addCommands() {
    return {
      setFigure:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: 'figure',
            attrs: { align: attrs.align || 'center' },
            content: [
              {
                type: 'image',
                attrs: { src: attrs.src, alt: attrs.alt || '', title: attrs.title || null },
              },
              {
                type: 'figcaption',
                content: attrs.caption ? [{ type: 'text', text: attrs.caption }] : [],
              },
            ],
          }),
      }
  },
})

export function buildExtensions(placeholder: string) {
  return [
    StarterKit.configure({
      // Link is added below with the product's own options; StarterKit v3 would otherwise register
      // a second copy under the same name.
      link: false,
      heading: { levels: [1, 2, 3] },
    }),
    Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener' } }),
    Image.configure({ inline: false, allowBase64: false }),
    Figure,
    Figcaption,
    TableKit.configure({ table: { resizable: false } }),
    Placeholder.configure({ placeholder }),
    CharacterCount,
  ]
}

/** Every heading, image alt and link the draft contains — the analysis input, from the draft. */
export type DocInventory = {
  hasH1: boolean
  headings: string[]
  alts: string[]
  anchors: string[]
  anchorHosts: string[]
  images: { src: string; alt: string; caption: string; align: string }[]
  links: string[]
}

export function docInventory(doc: JSONContent | null | undefined): DocInventory {
  const inventory: DocInventory = { hasH1: false, headings: [], alts: [], anchors: [], anchorHosts: [], images: [], links: [] }
  const hosts = new Set<string>()

  const walk = (node: JSONContent | undefined, top: boolean) => {
    if (!node) return
    const markLinks = (node.marks || [])
      .filter((m) => m.type === 'link' && typeof m.attrs?.href === 'string')
      .map((m) => String(m.attrs?.href || ''))
    for (const href of markLinks) {
      inventory.anchors.push(href)
      inventory.links.push(href)
      try {
        const parsed = new URL(href)
        if (parsed.host) hosts.add(parsed.host)
      } catch {
        // a relative link has no host — it stays an anchor only, exactly as the server treats it
      }
    }
    if (node.type === 'heading') {
      const level = Number(node.attrs?.level || 1)
      const text = textOf(node)
      if (level === 1) inventory.hasH1 = true
      inventory.headings.push('#'.repeat(level) + ' ' + text)
    }
    if (node.type === 'image') {
      const src = String(node.attrs?.src || '')
      const alt = String(node.attrs?.alt || '')
      if (top) inventory.alts.push(alt)
      inventory.images.push({ src, alt, caption: '', align: 'center' })
    }
    if (node.type === 'figure') {
      const img = (node.content || []).find((c) => c.type === 'image')
      const cap = (node.content || []).find((c) => c.type === 'figcaption')
      const src = String(img?.attrs?.src || '')
      const alt = String(img?.attrs?.alt || '')
      inventory.alts.push(alt)
      inventory.images.push({
        src,
        alt,
        caption: cap ? textOf(cap) : '',
        align: String(node.attrs?.align || 'center'),
      })
    }
    for (const child of node.content || []) walk(child, false)
  }

  walk(doc ?? undefined, true)
  inventory.anchorHosts = [...hosts]
  return inventory
}

export function textOf(node: JSONContent | undefined): string {
  if (!node) return ''
  if (node.type === 'text') return String(node.text || '')
  return (node.content || []).map((c) => textOf(c)).join('')
}

/**
 * The allowlist from docs/STUDIO-CONTRACTS.md §1, applied before the draft leaves the browser.
 *
 * The server sanitises again (on the way in *and* on the way out, per the contract) and is the only
 * authority — this pass exists so a pasted `<script>` never sits in the DOM of the studio, not to
 * replace the server's check. Attributes outside the allowlist are dropped, `javascript:` and
 * `data:` URLs are refused (except the image types the contract allows).
 */
const ALLOWED_TAGS: Record<string, string[]> = {
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [],
  p: [], ul: [], ol: [], li: [],
  strong: [], em: [], u: [], s: [],
  a: ['href', 'rel', 'target', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  figure: ['data-align'], figcaption: [],
  blockquote: [], table: [], thead: [], tbody: [], tr: [], th: [], td: [],
  br: [], hr: [], code: [], pre: [],
}

const SAFE_HREF = /^(https?:|mailto:|tel:|\/|#|\.\.?\/)/i
const SAFE_IMG = /^(https?:|\/|\.\.?\/|data:image\/(png|jpeg|webp|avif);)/i

export function sanitizeHtml(html: string): string {
  if (typeof window === 'undefined' || !window.DOMParser) return html
  const doc = new window.DOMParser().parseFromString('<body>' + html + '</body>', 'text/html')
  const body = doc.body
  const COMMENT_NODE = 8
  const walker = doc.createTreeWalker(body, window.NodeFilter.SHOW_ELEMENT | window.NodeFilter.SHOW_COMMENT)
  const drop: ChildNode[] = []
  let node = walker.nextNode()
  while (node) {
    if (node.nodeType === COMMENT_NODE) {
      drop.push(node as ChildNode)
    } else {
      const element = node as HTMLElement
      const tag = element.tagName.toLowerCase()
      const allowed = ALLOWED_TAGS[tag]
      if (!allowed) {
        drop.push(element)
      } else {
        for (const attr of [...element.attributes]) {
          const name = attr.name.toLowerCase()
          if (!allowed.includes(name)) {
            element.removeAttribute(attr.name)
            continue
          }
          if ((name === 'href' || name === 'src') && !(name === 'href' ? SAFE_HREF : SAFE_IMG).test(attr.value.trim())) {
            element.removeAttribute(attr.name)
          }
        }
        if (tag === 'a' && element.getAttribute('target') === '_blank' && !element.getAttribute('rel')) {
          element.setAttribute('rel', 'noopener')
        }
      }
    }
    node = walker.nextNode()
  }
  for (const n of drop) {
    // Unwrap a disallowed element's children instead of deleting the text they carry.
    if (n.nodeType === COMMENT_NODE) {
      n.remove()
      continue
    }
    const element = n as HTMLElement
    if (element.tagName.toLowerCase() === 'script' || element.tagName.toLowerCase() === 'style') {
      element.remove()
      continue
    }
    while (element.firstChild) element.parentNode?.insertBefore(element.firstChild, element)
    element.remove()
  }
  return body.innerHTML
}

/**
 * A stored body → the document Tiptap loads.
 *
 * The scan stores the page's *extracted text* (`# Heading` lines, blank-line paragraphs), while a
 * body saved by an editor is HTML. Both are real product data, so the studio renders both: markup is
 * loaded as markup, and extracted text is turned back into the structure its own markers describe —
 * the marker characters are consumed, no sentence is added or removed. A body that is neither
 * (empty) loads an empty paragraph.
 */
export function toEditorContent(stored: string | null | undefined): string {
  const value = String(stored || '').trim()
  if (!value) return '<p></p>'
  if (/<[a-z][^>]*>/i.test(value)) return value
  return textToHtml(value)
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function textToHtml(text: string): string {
  const out: string[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (!paragraph.length) return
    out.push('<p>' + escapeHtml(paragraph.join(' ')) + '</p>')
    paragraph = []
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) {
      flush()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      const level = Math.min(6, heading[1].length)
      out.push('<h' + level + '>' + escapeHtml(heading[2]) + '</h' + level + '>')
      continue
    }
    paragraph.push(line)
  }
  flush()
  return out.join('')
}

export function initialContent(html: string | null | undefined): { html: string } {
  return { html: toEditorContent(html) }
}
