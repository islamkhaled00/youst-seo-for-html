/**
 * The SEO Assistant beside a live draft — the component's own workspace.
 *
 * STUDIO-1's studio route mounts the same `SeoAssistant` component in its SEO inspector, with its
 * own document state. This screen exists so the component can be exercised (and accepted) on its
 * own: it loads one stored page, keeps an editable draft in local state, calls the product's live
 * analysis route, and feeds the assistant. Applying a suggestion changes **this draft only** —
 * nothing is written to the store and nothing is published.
 *
 * It is a harness in the honest sense: no fixture, no mocked analysis, no invented score. Every
 * number and every finding below came from `POST /api/v1/websites/:wid/pages/:pid/analysis`.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useSearch } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Play, PenLine } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { usePages } from '@/hooks/use-api'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { SeoAssistant, type AssistantStatus } from './seo-assistant'
import { classifyAnalysisFailure, fetchPageRecord, runAnalysis, type AnalysisResponse } from './api'
import type { DraftChange, FindingLocation } from './analysis-layer'
import { useAssistantT } from './messages'

type Draft = {
  title: string
  description: string
  slug: string
  content: string
  keyphrase: string
}

const FIELDS = ['title', 'description', 'slug', 'content', 'keyphrase'] as const
type FieldName = (typeof FIELDS)[number]

export function SeoAssistantHarness() {
  const { t } = useI18n()
  const tt = useAssistantT()
  const { siteId, site } = useSiteContext()
  const search = useSearch({ strict: false }) as { page?: string }
  const pages = usePages(siteId)
  const rows = pages.data?.rows ?? []

  const [pageId, setPageId] = useState<string | null>(search.page || null)
  const activePageId = useMemo(() => {
    if (pageId && rows.some((row) => row.id === pageId)) return pageId
    return rows[0]?.id ?? null
  }, [pageId, rows])

  const record = useQuery({
    queryKey: ['assistant-record', siteId || 'none', activePageId || 'none'],
    queryFn: () => fetchPageRecord(siteId as string, activePageId as string),
    enabled: Boolean(siteId && activePageId),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })

  const stored = record.data?.record
  const [syncedSource, setSyncedSource] = useState(stored)
  const [draft, setDraft] = useState<Draft>(() => ({
    title: String(stored?.title ?? ''),
    description: String(stored?.description ?? ''),
    slug: String(stored?.slug ?? ''),
    content: String(stored?.content ?? ''),
    keyphrase: String(stored?.keyphrase ?? ''),
  }))
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null)
  const [status, setStatus] = useState<AssistantStatus>('idle')
  const [failure, setFailure] = useState<{ status?: number; code?: string; message?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [applied, setApplied] = useState<string[]>([])
  const [highlight, setHighlight] = useState<{ field: FieldName; at: number } | null>(null)
  const inputs = useRef<Record<string, HTMLElement | null>>({})

  // The draft starts from what the store holds; a re-analysis is always the author's explicit act.
  // A new server record (different object identity) re-seeds the form in the same render, so no
  // effect writes state and no stale draft survives a page switch.
  if (stored !== syncedSource) {
    setSyncedSource(stored)
    setDraft({
      title: String(stored?.title ?? ''),
      description: String(stored?.description ?? ''),
      slug: String(stored?.slug ?? ''),
      content: String(stored?.content ?? ''),
      keyphrase: String(stored?.keyphrase ?? ''),
    })
    setAnalysis(null)
    setStatus('idle')
    setApplied([])
  }

  const analyse = useCallback(
    async (next?: Draft) => {
      if (!siteId || !activePageId) return
      const body = next ?? draft
      setBusy(true)
      setStatus('loading')
      setFailure(null)
      try {
        const result = await runAnalysis(siteId, activePageId, {
          content: body.content,
          title: body.title,
          description: body.description,
          slug: body.slug,
          keyphrase: body.keyphrase,
        })
        setAnalysis(result)
        setStatus('ready')
      } catch (error) {
        const classified = classifyAnalysisFailure(error)
        setAnalysis(null)
        setStatus(classified.state)
        setFailure({
          status: classified.failure.status || undefined,
          code: classified.failure.code,
          message: classified.failure.message,
        })
      } finally {
        setBusy(false)
      }
    },
    [siteId, activePageId, draft],
  )

  const setField = (field: FieldName, value: string) => setDraft((current) => ({ ...current, [field]: value }))

  /** A draft change proposed by the assistant — applied here, never sent to the server. */
  const applyChange = useCallback(
    (change: DraftChange) => {
      setDraft((current) => {
        const field = (FIELDS as readonly string[]).includes(change.field) ? (change.field as FieldName) : null
        if (!field) return current
        if (field === 'content' && change.op === 'replace' && change.find) {
          // Replace the exact anchor the fix named; when the anchor is gone the change is dropped
          // rather than guessed at.
          if (!current.content.includes(change.find)) return current
          return { ...current, content: current.content.replace(change.find, change.value) }
        }
        if (field === 'content' && change.op === 'insert') {
          return { ...current, content: change.at === 'start' ? change.value + current.content : current.content + change.value }
        }
        if (field === 'content' && change.op === 'append') {
          return { ...current, content: current.content + change.value }
        }
        return { ...current, [field]: change.value }
      })
      setApplied((list) => [...list, change.checkId + ':' + change.field])
      setHighlight({ field: (FIELDS as readonly string[]).includes(change.field) ? (change.field as FieldName) : 'content', at: Date.now() })
    },
    [],
  )

  const highlightField = useCallback((location: FindingLocation) => {
    const field = (FIELDS as readonly string[]).includes(String(location.field)) ? (location.field as FieldName) : 'content'
    setHighlight({ field, at: Date.now() })
  }, [])

  const jumpField = useCallback((location: FindingLocation) => {
    const field = (FIELDS as readonly string[]).includes(String(location.field)) ? (location.field as FieldName) : 'content'
    setHighlight({ field, at: Date.now() })
    const element = inputs.current[field]
    if (element) {
      element.scrollIntoView({ block: 'center' })
      element.focus()
    }
  }, [])

  const measuredTitleWidth = useMemo(() => {
    const width = analysis?.measurements?.titleWidth
    return typeof width === 'number' && Number.isFinite(width) ? width : null
  }, [analysis])

  const pageHref = activePageId ? site?.baseUrl : null

  return (
    <div className='grid min-w-0 gap-4'>
      <PageHeader
        title={tt('as.title')}
        description={
          <span className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
            {tt('as.endpoint')}
            {applied.length ? (
              <Badge variant='outline' className='text-[10px]'>
                {tt('as.appliedCount', { n: applied.length })}
              </Badge>
            ) : null}
          </span>
        }
        actions={
          <Button size='sm' onClick={() => void analyse()} disabled={busy || !activePageId} data-testid='assistant-run'>
            <Play className='size-3' aria-hidden='true' />
            {busy ? tt('as.reanalysing') : tt('as.reanalyse')}
          </Button>
        }
      />

      {siteId && rows.length ? (
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-[11px] text-muted-foreground'>{site?.name || siteId}</span>
          <Select value={activePageId || ''} onValueChange={(value) => setPageId(value)}>
            <SelectTrigger size='sm' className='max-w-md' aria-label={t('page.title')} data-testid='assistant-page'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {rows.map((row) => (
                <SelectItem key={row.id} value={row.id}>
                  {row.title || row.url || row.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {record.isFetching ? <span className='text-[11px] text-muted-foreground'>{t('shell.loading')}</span> : null}
          {record.error ? <span className='text-[11px] text-status-bad'>{t('shell.error')}</span> : null}
        </div>
      ) : null}

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={t('pages.selectSiteBody')} />
      ) : pages.isLoading ? (
        <LoadingPanel rows={3} />
      ) : pages.error ? (
        <ErrorPanel error={pages.error} onRetry={() => void pages.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyPanel title={t('pages.empty')} />
      ) : (
        <div className='grid min-w-0 gap-4 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]'>
          {/* ---- the draft the assistant comments on ---- */}
          <section className='grid min-w-0 content-start gap-3 rounded-xl border bg-card p-3' aria-labelledby='as-draft-title'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h2 id='as-draft-title' className='text-sm font-semibold'>
                {t('page.metadata')}
              </h2>
              <PenLine className='size-3 text-muted-foreground' aria-hidden='true' />
            </div>

            <label className='grid gap-1 text-[11px] font-medium'>
              {t('page.seoTitle')}
              <Input
                ref={(element) => { inputs.current.title = element }}
                value={draft.title}
                onChange={(event) => setField('title', event.target.value)}
                className={highlight?.field === 'title' ? 'ring-2 ring-primary' : ''}
                data-testid='assistant-draft-title'
              />
            </label>

            <label className='grid gap-1 text-[11px] font-medium'>
              {t('page.metaDescription')}
              <textarea
                ref={(element) => { inputs.current.description = element }}
                value={draft.description}
                onChange={(event) => setField('description', event.target.value)}
                rows={2}
                className={
                  'min-w-0 rounded-md border bg-background p-2 text-sm ' +
                  (highlight?.field === 'description' ? 'ring-2 ring-primary' : '')
                }
                data-testid='assistant-draft-description'
              />
            </label>

            <div className='grid grid-cols-2 gap-2'>
              <label className='grid gap-1 text-[11px] font-medium'>
                {t('page.slug')}
                <Input
                  ref={(element) => { inputs.current.slug = element }}
                  value={draft.slug}
                  onChange={(event) => setField('slug', event.target.value)}
                  className={highlight?.field === 'slug' ? 'ring-2 ring-primary' : ''}
                  dir='ltr'
                />
              </label>
              <label className='grid gap-1 text-[11px] font-medium'>
                {tt('as.field.keyphrase')}
                <Input
                  ref={(element) => { inputs.current.keyphrase = element }}
                  value={draft.keyphrase}
                  onChange={(event) => setField('keyphrase', event.target.value)}
                  className={highlight?.field === 'keyphrase' ? 'ring-2 ring-primary' : ''}
                />
              </label>
            </div>

            <label className='grid gap-1 text-[11px] font-medium'>
              {tt('as.field.content')}
              <textarea
                ref={(element) => { inputs.current.content = element }}
                value={draft.content}
                onChange={(event) => setField('content', event.target.value)}
                rows={14}
                className={
                  'min-w-0 rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed ' +
                  (highlight?.field === 'content' ? 'ring-2 ring-primary' : '')
                }
                data-testid='assistant-draft-content'
              />
            </label>

            <p className='text-[11px] text-muted-foreground'>{tt('as.draftOnly')}</p>
            {pageHref && record.data?.record.url ? (
              <p className='truncate text-[11px] text-muted-foreground'>
                <bdi dir='ltr'>{pageHref.replace(/\/$/, '') + record.data.record.url}</bdi>
              </p>
            ) : null}
          </section>

          <div className='min-w-0'>
            <SeoAssistant
              analysis={analysis}
              status={status}
              draft={{ ...draft, url: record.data?.record.url ?? null }}
              measuredTitleWidth={measuredTitleWidth}
              baseUrl={site?.baseUrl}
              failure={failure}
              reanalysing={busy}
              onReanalyze={() => void analyse()}
              onApplyChange={applyChange}
              onHighlightField={highlightField}
              onJumpField={jumpField}
            />
          </div>
        </div>
      )}
    </div>
  )
}
