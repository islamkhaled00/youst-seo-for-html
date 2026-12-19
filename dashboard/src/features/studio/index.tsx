/**
 * Content Studio — one page's body and metadata, edited in the dashboard shell.
 *
 * What each part is, and what it is not:
 *   - Shell: the dashboard's own nav/header/theme (see `_authenticated` layout). Nothing here
 *     re-renders the sidebar; focus mode asks the shell to hide it (`useStudioFocus`).
 *   - Document: a Tiptap draft with its own scroll; every keystroke updates the JSON in state, and
 *     only `sanitizeHtml` output would ever be sent to the server.
 *   - Inspector: metadata, search appearance and the product analysis, rendered from the response
 *     of `POST …/pages/:pid/analysis` — no second engine, no computed verdict.
 *   - Save: metadata through the existing page API; the body through the contract §1 route, shown
 *     verbatim, and reported as unavailable when this build does not serve it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useBlocker } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import type { JSONContent } from '@tiptap/core'
import type { Editor } from '@tiptap/react'
import { ArrowLeft, Eye, EyeOff, Maximize2, Minimize2, Monitor, Save } from 'lucide-react'
import { useI18n } from '@/i18n'
import { qk, usePage } from '@/hooks/use-api'
import { useSiteContext } from '@/context/site-provider'
import { useSetBreadcrumbTail } from '@/context/breadcrumb-store'
import { toApiFailure } from '@/lib/api'
import { pathOf } from '@/lib/utils'
import { useStudioFocus } from '@/stores/studio-focus'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { useStudioT } from './messages'
import {
  probePublish,
  publishContent,
  readContent,
  publishTarget as targetOf,
  saveMetadata,
  runAnalysis,
  versionTag,
  type AnalysisResponse,
  type PageRecordShape,
  type PublishCapability,
} from './api'
import { buildFindings, searchAppearance, type DraftPatch, type Finding } from './adapter'
import { docInventory, sanitizeHtml, toEditorContent } from './extensions'
import { StudioEditor, useStudioEditor } from './editor'
import {
  clampInspector,
  INSPECTOR_DEFAULT,
  INSPECTOR_MAX_RATIO,
  INSPECTOR_MIN,
  PatchDialog,
  ResizeHandle,
  StudioInspector,
  useTransientHighlight,
} from './inspector'
import { PublishDialog, PublishResultView, publishFailure, type PublishState } from './publish'
import { buildPreviewDocument, StudioPreviewDialog, usePagePreview } from './preview'

const WIDTH_KEY = 'rm.studio.inspectorWidth'

export function StudioFeature({ siteId, pageId }: { siteId: string; pageId: string }) {
  const tt = useStudioT()
  const { setSiteId, sites } = useSiteContext()
  const page = usePage(siteId, pageId)

  // The route owns the selected website, so the sidebar selector and the header agree with it.
  useEffect(() => {
    if (sites.some((s) => s.id === siteId)) setSiteId(siteId)
  }, [siteId, sites, setSiteId])

  if (page.isLoading) return <LoadingPanel rows={4} label={tt('st.loading')} />
  if (page.error) return <ErrorPanel error={page.error} onRetry={() => void page.refetch()} />
  if (!page.data?.record) {
    return <EmptyPanel title={tt('st.noPage')} body={pageId} />
  }
  return <StudioScreen key={siteId + ':' + pageId} siteId={siteId} pageId={pageId} record={page.data.record} />
}

function StudioScreen({ siteId, pageId, record }: { siteId: string; pageId: string; record: PageRecordShape }) {
  const tt = useStudioT()
  const { lang, dir, t } = useI18n()
  const { site } = useSiteContext()
  const queryClient = useQueryClient()
  const focus = useStudioFocus()

  // The FILE's revision and body, fetched from GET …/content. ifMatch compares against this,
  // not the record's "v7", and the editor must be seeded from it or a publish flattens the body.
  // The route requires ?file and ?region — the same target the publish call sends — so the read,
  // the editor and the publish agree on one file.
  const target = useMemo(() => targetOf(record), [record])
  const [fileRevision, setFileRevision] = useState<string | null>(null)
  const [fileHtml, setFileHtml] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [contentSettled, setContentSettled] = useState(false)
  const storedHtml = useMemo(
    () => (fileHtml !== null ? fileHtml : toEditorContent(record.content)),
    [fileHtml, record.content]
  )

  const [draft, setDraft] = useState<{ json: JSONContent | null; html: string }>({ json: null, html: storedHtml })
  const [baseline, setBaseline] = useState<string | null>(null)
  const [meta, setMeta] = useState({
    title: String(record.title || ''),
    description: String(record.description || ''),
    keyphrase: String(record.keyphrase || ''),
  })
  const [savedMeta, setSavedMeta] = useState(meta)
  const [metaSaving, setMetaSaving] = useState(false)
  const [metaSavedAt, setMetaSavedAt] = useState<number | null>(null)
  const [metaError, setMetaError] = useState<string | null>(null)
  const [version, setVersion] = useState<number>(record.version)
  useEffect(() => {
    let live = true
    readContent(pageId, { file: target.target.file, region: target.target.region })
      .then((snapshot) => {
        if (!live) return
        if (snapshot.revision) setFileRevision(snapshot.revision)
        if (typeof snapshot.html === 'string') setFileHtml(snapshot.html)
        setFileError(null)
      })
      .catch((error: unknown) => {
        if (!live) return
        const failure = toApiFailure(error)
        setFileError(failure.code || failure.message || 'unknown')
      })
      .finally(() => {
        if (live) setContentSettled(true)
      })
    return () => {
      live = false
    }
  }, [pageId, target])

  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null)
  const [analysisState, setAnalysisState] = useState<'idle' | 'running' | 'ready' | 'error'>('idle')
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [analysedHtml, setAnalysedHtml] = useState<string>('')
  const [highlight, setHighlight] = useState<'title' | 'description' | 'keyphrase' | 'heading' | 'body' | 'image' | 'link' | null>(null)
  const [patch, setPatch] = useState<DraftPatch | null>(null)
  const [patchOpen, setPatchOpen] = useState(false)
  const [appliedNote, setAppliedNote] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [width, setWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return INSPECTOR_DEFAULT
    const saved = Number(window.localStorage.getItem(WIDTH_KEY) || '')
    return Number.isFinite(saved) && saved >= INSPECTOR_MIN ? saved : INSPECTOR_DEFAULT
  })
  const [workspace, setWorkspace] = useState(1200)
  const [capability, setCapability] = useState<PublishCapability | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [publishState, setPublishState] = useState<PublishState>({ state: 'idle' })

  const rowRef = useRef<HTMLDivElement | null>(null)
  const metaRef = useRef(meta)
  const versionRef = useRef(version)
  useEffect(() => {
    metaRef.current = meta
  }, [meta])
  useEffect(() => {
    versionRef.current = version
  }, [version])

  const editor = useStudioEditor({
    content: storedHtml,
    placeholder: tt('st.draft.placeholder'),
    onUpdate: ({ json, html }) => setDraft({ json, html }),
  })

  useSetBreadcrumbTail([{ label: tt('st.title') }], [tt('st.title'), record.title, pageId])

  // One hydration for the draft. The editor is created from the record's text as a placeholder, so
  // it must adopt the file's marked region exactly once — after that GET settled — and the baseline
  // must be taken from that same document, or every later comparison invents a change.
  const hydrated = useRef(false)
  useEffect(() => {
    if (!editor || !contentSettled || hydrated.current) return
    hydrated.current = true
    editor.commands.setContent(fileHtml !== null ? fileHtml : toEditorContent(record.content), { emitUpdate: false })
    const json = editor.getJSON()
    // One-time hydration from the settled content read: the draft must adopt the file's region
    // exactly once, after the GET settled, and the baseline is taken from that same document.
    setDraft({ json, html: editor.getHTML() })
    setBaseline(JSON.stringify(json))
  }, [editor, contentSettled, fileHtml, record.content])

  // The shell hides the navigation while focus mode is on; leaving the screen must restore it.
  useEffect(() => () => useStudioFocus.getState().disable(), [])

  // Workspace width drives the 45% ceiling; a window resize can never leave the panel past it.
  // ResizeObserver reports the initial size when observe() is called, so no synchronous read.
  useEffect(() => {
    const element = rowRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setWorkspace(entry.contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // The stored width is a preference; the rendered width is always the clamped one.
  const panelWidth = clampInspector(width, workspace)

  useEffect(() => {
    if (typeof window !== 'undefined') window.localStorage.setItem(WIDTH_KEY, String(width))
  }, [width])

  useEffect(() => {
    let alive = true
    void probePublish(pageId).then((next) => {
      if (alive) setCapability(next)
    })
    return () => {
      alive = false
    }
  }, [pageId])

  const draftDirty = baseline !== null && draft.json !== null && JSON.stringify(draft.json) !== baseline
  const metaDirty =
    meta.title !== savedMeta.title || meta.description !== savedMeta.description || meta.keyphrase !== savedMeta.keyphrase
  const dirty = draftDirty || metaDirty

  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current,
    withResolver: true,
    enableBeforeUnload: dirty,
  })

  useTransientHighlight(highlight, () => setHighlight(null))

  const inventory = useMemo(() => docInventory(draft.json), [draft.json])
  const findings = useMemo(
    () => (analysis ? buildFindings(analysis, meta, { hasH1: inventory.hasH1 }) : null),
    [analysis, meta, inventory.hasH1]
  )
  const appearance = useMemo(
    () =>
      searchAppearance({
        title: meta.title,
        description: meta.description,
        url: record.url,
        siteName: site?.name || '',
        siteUrl: site?.baseUrl || '',
        titleWidth: analysis?.measurements?.titleWidth ?? null,
        titleWidthEstimate: analysis?.measurements?.titleWidthEstimate ?? true,
      }),
    [meta.title, meta.description, record.url, site?.name, site?.baseUrl, analysis]
  )
  const stale = !!analysis && !!analysedHtml && !!draft.html && analysedHtml !== draft.html

  const analyse = useCallback(async () => {
    if (!editor) return
    setAnalysisState('running')
    setAnalysisError(null)
    const json = editor.getJSON()
    const inv = docInventory(json)
    const current = metaRef.current
    try {
      const response = await runAnalysis(siteId, pageId, {
        content: editor.getHTML(),
        title: current.title,
        description: current.description,
        keyphrase: current.keyphrase,
        lang: lang === 'ar' ? 'ar' : 'en',
        headings: inv.headings,
        alts: inv.alts,
        anchors: inv.anchors,
        anchorHosts: inv.anchorHosts,
      })
      setAnalysis(response)
      setAnalysedHtml(editor.getHTML())
      setAnalysisState('ready')
    } catch (error) {
      const failure = toApiFailure(error)
      setAnalysisError((failure.status ? 'HTTP ' + failure.status + ' · ' : '') + failure.code)
      setAnalysisState('error')
    }
  }, [editor, lang, pageId, siteId])

  const autoRan = useRef(false)
  useEffect(() => {
    if (!editor || !contentSettled || autoRan.current) return
    autoRan.current = true
    void analyse()
  }, [editor, contentSettled, analyse])

  const saveMeta = useCallback(async () => {
    setMetaSaving(true)
    setMetaError(null)
    try {
      const result = await saveMetadata(
        siteId,
        pageId,
        { title: meta.title, description: meta.description, keyphrase: meta.keyphrase },
        versionRef.current
      )
      if (result?.record?.version) setVersion(result.record.version)
      setSavedMeta(meta)
      setMetaSavedAt(Date.now())
      void queryClient.invalidateQueries({ queryKey: qk.page(siteId, pageId) })
    } catch (error) {
      const failure = toApiFailure(error)
      setMetaError((failure.status ? 'HTTP ' + failure.status + ' · ' : '') + failure.code + ' — ' + failure.message)
    } finally {
      setMetaSaving(false)
    }
  }, [meta, pageId, queryClient, siteId])

  const publish = useCallback(async () => {
    if (!editor) return
    if (!fileRevision) {
      // Publishing without the file's revision would either lie about concurrency or be
      // rejected; say which, instead of sending a tag the server cannot match.
      setPublishState({
        state: 'error',
        failure: {
          status: 0,
          code: 'ENOREVISION',
          message: fileError
            ? 'the file revision could not be read: ' + fileError
            : 'the file revision could not be read',
        },
      })
      return
    }
    setPublishState({ state: 'publishing' })
    try {
      const result = await publishContent(pageId, {
        html: sanitizeHtml(editor.getHTML()),
        title: metaRef.current.title,
        ifMatch: fileRevision ?? '',
        target: target.target,
        publish: true,
      })
      setPublishState({ state: 'done', result })
      if (result.revision) setFileRevision(result.revision)
      void queryClient.invalidateQueries({ queryKey: qk.page(siteId, pageId) })
    } catch (error) {
      setPublishState({ state: 'error', failure: publishFailure(error) })
    }
  }, [editor, pageId, queryClient, siteId, target, fileRevision, fileError])

  const jump = useCallback(
    (finding: Finding) => {
      const field = finding.field
      if (field === 'title' || field === 'description' || field === 'keyphrase') {
        setHighlight(field)
        const id = 'studio-meta-' + field
        const element = document.getElementById(id)
        element?.focus()
        element?.scrollIntoView({ block: 'nearest' })
        return
      }
      if (!editor) return
      if (field === 'heading' || field === 'image' || field === 'link' || field === 'body') {
        setHighlight(field)
        const pos = firstPosition(editor, field)
        if (pos === null) editor.chain().focus('start').scrollIntoView().run()
        else editor.chain().focus().setTextSelection(Math.min(pos + 1, editor.state.doc.content.size)).scrollIntoView().run()
      }
    },
    [editor]
  )

  const preview = useCallback((finding: Finding) => {
    if (!finding.patch) return
    setPatch(finding.patch)
    setPatchOpen(true)
  }, [])

  const applyPatch = useCallback(
    (next: DraftPatch) => {
      if (next.kind === 'insert-h1' && editor) {
        const text = next.after.replace(/^#\s*/, '')
        editor.chain().focus().insertContentAt(0, { type: 'heading', attrs: { level: 1 }, content: text ? [{ type: 'text', text }] : [] }).run()
      } else if (next.kind === 'set-title') {
        setMeta((current) => ({ ...current, title: next.after }))
      } else if (next.kind === 'set-description') {
        setMeta((current) => ({ ...current, description: next.after }))
      }
      setPatchOpen(false)
      setAppliedNote(true)
      window.setTimeout(() => setAppliedNote(false), 6000)
      if (analysis) window.setTimeout(() => void analyse(), 350)
    },
    [analyse, analysis, editor]
  )

  // ---- page preview -------------------------------------------------------------------------
  // Opening only snapshots the ProseMirror selection and builds a document from the draft; the
  // editor document is never mutated. Closing restores the exact range, so the author lands on the
  // caret they left, not on the top of the page.
  const previewSelection = useRef<{ from: number; to: number } | null>(null)
  const buildPagePreview = useCallback(
    () =>
      buildPreviewDocument({
        draftHtml: draft.html,
        record,
        site: site ? { id: site.id, name: site.name, baseUrl: site.baseUrl } : null,
        lang: lang === 'ar' ? 'ar' : 'en',
        dir: dir === 'rtl' ? 'rtl' : 'ltr',
      }),
    [draft.html, record, site, lang, dir]
  )
  const pagePreview = usePagePreview(buildPagePreview)
  const openPagePreview = useCallback(() => {
    if (!editor) return
    previewSelection.current = { from: editor.state.selection.from, to: editor.state.selection.to }
    pagePreview.show()
  }, [editor, pagePreview])
  const closePagePreview = useCallback(() => pagePreview.hide(), [pagePreview])
  const restorePreviewSelection = useCallback(
    (event?: Event) => {
      event?.preventDefault()
      const saved = previewSelection.current
      if (!editor || !saved) return
      const max = editor.state.doc.content.size
      editor
        .chain()
        .focus()
        .setTextSelection({ from: Math.min(saved.from, max), to: Math.min(saved.to, max) })
        .run()
    },
    [editor]
  )

  const saveState = draftDirty ? 'dirty' : metaDirty ? 'dirty' : metaSavedAt ? 'saved' : 'idle'
  const published = publishState.state === 'done' ? publishState.result : null

  return (
    <div className='flex h-full min-h-0 w-full flex-col' data-testid='studio-screen' data-focus={focus.active ? 'on' : 'off'}>
      <header className='flex flex-wrap items-center gap-2 border-b bg-card px-2 py-1.5' data-testid='studio-header'>
        <Button variant='ghost' size='sm' className='h-8 gap-1 px-1.5' asChild>
          <Link to='/pages/$pageId' params={{ pageId }} search={{ site: siteId }}>
            <ArrowLeft className='size-4' aria-hidden='true' />
            <span className='sr-only sm:not-sr-only'>{tt('st.backToPage')}</span>
          </Link>
        </Button>
        <div className='min-w-0'>
          <p className='truncate text-sm font-semibold'>{meta.title || tt('st.title')}</p>
          <bdi dir='ltr' className='block truncate text-[10px] text-muted-foreground'>
            {pathOf(record.url) || pageId}
          </bdi>
        </div>
        <Badge variant='outline' className='text-[10px] font-normal'>
          <bdi dir='ltr'>v{version}</bdi>
        </Badge>
        <span
          className={
            'ms-2 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] ' +
            (saveState === 'dirty' ? 'border-status-warning/50 text-status-warning' : 'text-muted-foreground')
          }
          aria-live='polite'
          data-testid='studio-save-state'
          data-state={saveState}
          role='status'
        >
          {saveState === 'dirty' ? tt('st.save.dirty') : saveState === 'saved' ? tt('st.save.saved') : tt('st.save.idle')}
        </span>
        {appliedNote ? (
          <span className='text-[10px] text-muted-foreground' data-testid='studio-applied'>
            {tt('st.patch.applied')}
          </span>
        ) : null}

        <div className='ms-auto flex items-center gap-1'>
          <Button
            size='sm'
            variant='ghost'
            className='h-8 gap-1 px-1.5'
            onClick={openPagePreview}
            disabled={!editor || baseline === null}
            aria-label={tt('st.preview.page')}
            data-testid='studio-preview-open'
          >
            <Monitor className='size-4' aria-hidden='true' />
            <span className='hidden text-xs lg:inline'>{tt('st.preview.page')}</span>
          </Button>
          {focus.active ? null : (
            <Button
              size='sm'
              variant='ghost'
              className='h-8 gap-1 px-1.5'
              onClick={() => setInspectorOpen((v) => !v)}
              aria-pressed={inspectorOpen}
              data-testid='studio-toggle-inspector'
            >
              {inspectorOpen ? <EyeOff className='size-4' /> : <Eye className='size-4' />}
              <span className='hidden text-xs lg:inline'>{inspectorOpen ? tt('st.inspector.close') : tt('st.inspector.open')}</span>
            </Button>
          )}
          <Button
            size='sm'
            variant={focus.active ? 'secondary' : 'ghost'}
            className='h-8 gap-1 px-1.5'
            onClick={() => {
              if (focus.active) {
                focus.disable()
              } else {
                focus.enable()
              }
              setInspectorOpen(focus.active)
            }}
            aria-pressed={focus.active}
            title={tt('st.focus.hint')}
            data-testid='studio-toggle-focus'
          >
            {focus.active ? <Minimize2 className='size-4' /> : <Maximize2 className='size-4' />}
            <span className='hidden text-xs lg:inline'>{focus.active ? tt('st.focus.exit') : tt('st.focus.enter')}</span>
          </Button>
          <Button size='sm' variant='outline' className='h-8 gap-1' onClick={() => void saveMeta()} disabled={!metaDirty || metaSaving} data-testid='studio-save-metadata-2'>
            <Save className='size-3.5' />
            <span className='hidden text-xs lg:inline'>{tt('st.metadata.save')}</span>
          </Button>
          <Button size='sm' className='h-8' onClick={() => setPublishOpen(true)} data-testid='studio-publish'>
            {tt('st.publish.button')}
          </Button>
        </div>
      </header>

      {capability?.state === 'unavailable' ? (
        <p className='border-b bg-status-warning/10 px-3 py-1 text-[11px] text-status-warning' data-testid='studio-publish-unavailable-banner'>
          {tt('st.publish.unavailable')}
        </p>
      ) : null}

      {published ? (
        <div className='border-b px-3 py-2' data-testid='studio-publish-status'>
          <PublishResultView result={published} />
        </div>
      ) : null}

      <div ref={rowRef} className='flex min-h-0 flex-1' data-testid='studio-workspace'>
        {editor && contentSettled ? (
          <StudioEditor editor={editor} highlight={highlight === 'heading' || highlight === 'body' || highlight === 'image' || highlight === 'link'} />
        ) : (
          <div className='flex flex-1 items-center justify-center text-sm text-muted-foreground'>{tt('st.loading')}</div>
        )}

        {!focus.active && inspectorOpen ? (
          <>
            <ResizeHandle width={panelWidth} workspace={workspace} dir={dir} onChange={setWidth} />
            <aside
              className='flex min-h-0 shrink-0 flex-col border-s bg-card/40'
              style={{ width: panelWidth }}
              data-testid='studio-inspector'
              aria-label={tt('st.inspector.title')}
            >
              <StudioInspector
                controller={{
                  meta,
                  onMetaChange: (field, value) => setMeta((current) => ({ ...current, [field]: value })),
                  metaDirty,
                  saving: metaSaving,
                  onSaveMetadata: () => void saveMeta(),
                  metaSavedAt,
                  metaError,
                  highlight,
                  appearance,
                  analysis,
                  findings,
                  analysisState: stale ? 'stale' : analysisState === 'ready' ? 'ready' : analysisState,
                  analysisError,
                  onAnalyse: () => void analyse(),
                  onJump: jump,
                  onPreview: preview,
                }}
              />
            </aside>
          </>
        ) : null}
      </div>

      <footer className='flex items-center justify-between gap-2 border-t bg-card/60 px-3 py-1 text-[10px] text-muted-foreground'>
        <span>
          {t('editor.title')} · <bdi dir='ltr'>{pageId}</bdi>
        </span>
        <span className='flex items-center gap-2'>
          <bdi dir='ltr'>{tt('st.footer.bytes', { n: draft.html.length })}</bdi>
          <bdi dir='ltr'>{tt('st.footer.max', { n: Math.max(INSPECTOR_MIN, Math.floor(workspace * INSPECTOR_MAX_RATIO)) })}</bdi>
        </span>
      </footer>

      <StudioPreviewDialog
        open={pagePreview.open}
        onOpenChange={(open) => (open ? pagePreview.show() : closePagePreview())}
        documentHtml={pagePreview.documentHtml}
        loading={pagePreview.busy}
        error={pagePreview.error}
        onCloseAutoFocus={restorePreviewSelection}
      />

      <PatchDialog patch={patch} open={patchOpen} onOpenChange={setPatchOpen} onApply={applyPatch} />

      <PublishDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        target={target.target}
        derived={target.derived}
        ifMatch={versionTag(version)}
        capability={capability}
        publishState={publishState}
        onPublish={() => void publish()}
        dirty={dirty}
      />

      <AlertDialog open={blocker.status === 'blocked'} onOpenChange={(open) => (!open ? blocker.reset?.() : undefined)}>
        <AlertDialogContent data-testid='studio-dirty-dialog'>
          <AlertDialogHeader>
            <AlertDialogTitle>{tt('st.dirty.title')}</AlertDialogTitle>
            <AlertDialogDescription>{tt('st.dirty.body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>{tt('st.dirty.stay')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => blocker.proceed?.()}>{tt('st.dirty.leave')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/**
 * First position of the kind of node a finding points at, in document order.
 *
 * A finding names a field, not a node: the inspector highlights the field and jumps to its first
 * occurrence so the author lands on the thing the engine measured, not on the top of the page.
 */
function firstPosition(editor: Editor, field: 'heading' | 'body' | 'image' | 'link'): number | null {
  if (field === 'body') return 0
  let found: number | null = null
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false
    if (field === 'heading' && node.type.name === 'heading' && (node.attrs as { level?: number }).level === 1) {
      found = pos
      return false
    }
    if (field === 'heading' && node.type.name === 'heading') {
      found = pos
      return false
    }
    if (field === 'image' && (node.type.name === 'figure' || node.type.name === 'image')) {
      found = pos
      return false
    }
    if (field === 'link' && node.isText && node.marks.some((mark) => mark.type.name === 'link')) {
      found = pos
      return false
    }
    return true
  })
  return found
}

