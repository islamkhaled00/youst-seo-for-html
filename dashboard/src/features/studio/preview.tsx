/**
 * «معاينة الصفحة» — the draft inside a page-shaped document, assembled in the browser.
 *
 * Why it is built here and not by the server:
 *   - the product API has no page-preview route. The one read that exists,
 *     `GET /api/v1/pages/:id/content?file=…&region=…`, returns the *editable region* and the file's
 *     sha256 revision — not the surrounding template (head, header, footer). The server is out of
 *     this workstream's scope, so the frame around the region is rebuilt here.
 *   - the draft never leaves the browser except through `sanitizeHtml`; nothing is written and the
 *     publish route is never called. The preview is a pure function of the draft plus the page record.
 *
 * The iframe is sandboxed with no tokens: no scripts, no same-origin access, no forms, no popups.
 * Images from the site are fetched through the product's own, authenticated `images/file` route and
 * inlined as data URLs, so the sandbox can display them without credentials of its own.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useStudioT } from './messages'
import { sanitizeHtml } from './extensions'
import type { PageRecordShape } from './api'

export type PreviewSite = { id: string; name?: string | null; baseUrl?: string | null }

export type PreviewInput = {
  draftHtml: string
  record: PageRecordShape
  site: PreviewSite | null
  /** The UI language, used only when the page carries no locale of its own. */
  lang: 'ar' | 'en'
  dir: 'rtl' | 'ltr'
}

const MAX_INLINE_IMAGES = 8
const MAX_INLINE_BYTES = 1_500_000

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The page's own language where the record carries one; the studio language otherwise. */
export function previewLanguage(input: PreviewInput): { lang: 'ar' | 'en'; dir: 'rtl' | 'ltr' } {
  const locale = String((input.record as { locale?: string | null }).locale || '').toLowerCase()
  if (locale.startsWith('ar')) return { lang: 'ar', dir: 'rtl' }
  if (locale) return { lang: 'en', dir: 'ltr' }
  return { lang: input.lang, dir: input.dir }
}

function baseUrlOf(site: PreviewSite | null): string {
  const raw = String(site?.baseUrl || '').trim()
  if (!raw) return ''
  try {
    return new URL(raw).origin + '/'
  } catch {
    return raw.endsWith('/') ? raw : raw + '/'
  }
}

/**
 * Site-relative path for a draft image source, or null when it is not the site's own asset.
 * External images keep their absolute URL; data/blob URLs are already self-contained.
 */
function sitePathOf(src: string, base: string): string | null {
  const value = src.trim()
  if (!value || /^(data|blob|javascript):/i.test(value)) return null
  try {
    const resolved = new URL(value, base || window.location.origin)
    if (!base) return resolved.pathname + resolved.search
    const own = new URL(base)
    if (resolved.origin !== own.origin) return null
    return resolved.pathname.replace(/^\/+/, '') + resolved.search
  } catch {
    return value.startsWith('/') ? value.slice(1) : value
  }
}

async function inlineImage(siteId: string, path: string): Promise<string | null> {
  if (!siteId || !path) return null
  try {
    const response = await fetch(
      '/api/v1/images/file?websiteId=' + encodeURIComponent(siteId) + '&src=' + encodeURIComponent(path),
      { credentials: 'include', headers: { accept: 'image/*' } }
    )
    if (!response.ok) return null
    const blob = await response.blob()
    if (!blob.size || blob.size > MAX_INLINE_BYTES) return null
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/**
 * Build the whole preview document: the draft's sanitised body inside a page frame that carries the
 * page's language/direction, title, site name and path. Absolute URLs keep links pointing at the
 * site; the site's own images are inlined so the sandboxed frame can paint them.
 */
export async function buildPreviewDocument(input: PreviewInput): Promise<string> {
  const base = baseUrlOf(input.site)
  const { lang, dir } = previewLanguage(input)
  const body = sanitizeHtml(input.draftHtml || '')
  const parsed = new DOMParser().parseFromString('<body>' + body + '</body>', 'text/html')

  const images = [...parsed.body.querySelectorAll('img')]
  // First make every URL absolute, so a failed inline fetch still leaves a valid element.
  for (const image of images) {
    const raw = image.getAttribute('src') || ''
    if (!raw || /^(data|blob):/i.test(raw)) continue
    try {
      image.setAttribute('src', new URL(raw, base || window.location.origin).href)
    } catch {
      /* a malformed source stays exactly as the author wrote it */
    }
  }
  await Promise.all(
    images.slice(0, MAX_INLINE_IMAGES).map(async (image) => {
      const raw = image.getAttribute('src') || ''
      const path = sitePathOf(raw, base)
      if (!path) return
      const data = await inlineImage(input.site?.id || '', path)
      if (data) image.setAttribute('src', data)
    })
  )
  for (const anchor of [...parsed.body.querySelectorAll('a')]) {
    const raw = anchor.getAttribute('href') || ''
    if (!raw || /^(mailto|tel|#)/i.test(raw)) continue
    try {
      anchor.setAttribute('href', new URL(raw, base || window.location.origin).href)
    } catch {
      /* keep the author's href */
    }
  }

  const pageLang = lang
  const title = String(input.record.title || '')
  const siteName = String(input.site?.name || '')
  const path = String(input.record.url || '')
  const origin = base.replace(/\/$/, '')

  return [
    '<!doctype html>',
    '<html lang="' + pageLang + '" dir="' + dir + '">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    base ? '<base href="' + escapeHtml(base) + '">' : '',
    '<title>' + escapeHtml(title || path) + '</title>',
    '<style>',
    ':root{color-scheme:light}',
    'html,body{margin:0;padding:0;background:#fff}',
    'body{font-family:system-ui,"Segoe UI",Tahoma,sans-serif;line-height:1.75;color:#1d2430}',
    '.rm-page{max-width:900px;margin:0 auto;padding:0 24px 32px}',
    '.rm-page-header{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:baseline;justify-content:space-between;',
    'border-bottom:1px solid #e5e7eb;padding:18px 0 12px;margin-bottom:24px}',
    '.rm-page-site{font-weight:600;font-size:.95rem}',
    '.rm-page-path{font-size:.75rem;color:#6b7280;direction:ltr}',
    '.rm-page-body h1{font-size:2rem;line-height:1.3;margin:.2em 0 .6em}',
    '.rm-page-body h2{font-size:1.5rem;line-height:1.35;margin:1.2em 0 .5em}',
    '.rm-page-body h3{font-size:1.2rem;margin:1em 0 .4em}',
    '.rm-page-body p{margin:0 0 1em}',
    '.rm-page-body figure{margin:1.5em 0;padding:0}',
    '.rm-page-body figure[data-align="center"]{text-align:center}',
    '.rm-page-body figure[data-align="end"]{text-align:end}',
    '.rm-page-body figure[data-align="start"]{text-align:start}',
    '.rm-page-body img{max-width:100%;height:auto;border-radius:4px}',
    '.rm-page-body figcaption{font-size:.8rem;color:#6b7280;margin-top:.4em}',
    '.rm-page-body blockquote{border-inline-start:3px solid #d1d5db;margin:1em 0;padding-inline-start:1em;color:#374151}',
    '.rm-page-body table{border-collapse:collapse;width:100%;margin:1em 0}',
    '.rm-page-body th,.rm-page-body td{border:1px solid #e5e7eb;padding:6px 8px;text-align:start}',
    '.rm-page-body a{color:#1a56db;text-decoration:underline}',
    '.rm-page-footer{border-top:1px solid #e5e7eb;margin-top:32px;padding-top:12px;font-size:.75rem;color:#6b7280}',
    '</style>',
    '</head>',
    '<body>',
    '<div class="rm-page">',
    '<header class="rm-page-header"><span class="rm-page-site">' + escapeHtml(siteName || title) + '</span>',
    '<span class="rm-page-path">' + escapeHtml(path || origin) + '</span></header>',
    '<main class="rm-page-body" data-rm-region="main">' + parsed.body.innerHTML + '</main>',
    '<footer class="rm-page-footer">' + escapeHtml(siteName || '') + (origin ? ' · ' + escapeHtml(origin) : '') + '</footer>',
    '</div>',
    '</body>',
    '</html>',
  ]
    .filter(Boolean)
    .join('\n')
}

export function StudioPreviewDialog({
  open,
  onOpenChange,
  documentHtml,
  loading,
  error,
  onCloseAutoFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  documentHtml: string | null
  loading: boolean
  error: string | null
  onCloseAutoFocus: (event: Event) => void
}) {
  const tt = useStudioT()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className='flex h-[92vh] w-[min(1120px,96vw)] max-w-none flex-col gap-2 p-3 sm:p-4'
        data-testid='studio-preview-dialog'
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className='shrink-0 pe-8'>
          <DialogTitle>{tt('st.preview.title')}</DialogTitle>
          <DialogDescription className='text-[11px] leading-snug' data-testid='studio-preview-note'>
            {tt('st.preview.note')}
          </DialogDescription>
        </DialogHeader>
        <div className='relative min-h-0 flex-1 overflow-hidden rounded-md border bg-white' data-testid='studio-preview-stage'>
          {loading ? (
            <div className='absolute inset-0 z-10 grid place-items-center bg-background/80 text-sm text-muted-foreground'>
              {tt('st.preview.loading')}
            </div>
          ) : null}
          {error ? (
            <div className='absolute inset-0 z-10 grid place-items-center p-6 text-center text-sm text-status-bad'>{error}</div>
          ) : null}
          {documentHtml ? (
            <iframe
              title={tt('st.preview.frame')}
              data-testid='studio-preview-frame'
              sandbox=''
              srcDoc={documentHtml}
              className='h-full w-full border-0 bg-white'
            />
          ) : null}
        </div>
        <DialogFooter className='shrink-0'>
          <Button variant='outline' size='sm' onClick={() => onOpenChange(false)} data-testid='studio-preview-close'>
            {tt('st.preview.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * State machine for the preview: opening snapshots the selection and renders once; closing is the
 * caller's cue to restore the caret. Nothing here touches the editor's document.
 */
export function usePagePreview(build: () => Promise<string>) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [documentHtml, setDocumentHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const buildRef = useRef(build)
  useEffect(() => {
    buildRef.current = build
  }, [build])

  useEffect(() => {
    if (!open) return
    let live = true
    buildRef
      .current()
      .then((html) => {
        if (!live) return
        setDocumentHtml(html)
      })
      .catch((failure: unknown) => {
        if (!live) return
        setError(failure instanceof Error ? failure.message : String(failure))
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [open])

  // Busy/error are set by the action that opens the preview, not by the effect above.
  const show = useCallback(() => {
    setBusy(true)
    setError(null)
    setDocumentHtml(null)
    setOpen(true)
  }, [])
  const hide = useCallback(() => setOpen(false), [])
  return { open, busy, documentHtml, error, show, hide, setOpen }
}
