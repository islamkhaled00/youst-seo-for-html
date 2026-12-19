/**
 * The Image Studio library — a windowed grid (the default) and a windowed list.
 *
 * Both views render the same server rows; the grid shows the picture, the list shows the
 * attributes. The window is fixed-height, so a 2 000-occurrence library mounts a few dozen nodes,
 * and the count on screen is the server's count, not the mounted one.
 *
 * Nothing here decides anything about an image: the state badge, the shared-file count and the alt
 * verdict all come from the audit row the server produced.
 */
import { useRef, useState } from 'react'
import type { Lang } from '@/i18n/messages'
import { Badge } from '@/components/ui/badge'
import { ImageOff, Images, Share2 } from 'lucide-react'
import { pathOf } from '@/lib/utils'
import { imageUrl, type ImageRow } from './api'
import { formatBytes } from './format'
import { useImageT } from './messages'
import { columnsFor, useScrollMeasure, windowRange } from './use-windowed'

export type LibraryViewMode = 'grid' | 'list'

const CARD_HEIGHT = 236
const CARD_GAP = 12
const LIST_HEIGHT = 68

/**
 * The card's picture.
 *
 * The source is the site's own file through `GET /api/v1/images/file` (a thumbnail of the bytes on
 * disk). When that request fails — file deleted since the audit, a path the server refuses, a
 * format the browser cannot decode — the card renders a labelled placeholder. It used to render
 * nothing but an empty grey box, which reads as "the dashboard is broken" rather than "this file
 * could not be read"; and nothing in this component ever draws a brand asset, so a card can never
 * show the product logo in place of the site's picture.
 */
function Thumb({
  siteId,
  src,
  width,
  tt,
  className,
}: {
  siteId: string
  src: string
  width: number
  tt: ReturnType<typeof useImageT>
  className: string
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span
        className={'grid size-full place-items-center gap-0.5 bg-muted/60 px-1 text-center ' + className}
        data-testid='image-thumb-missing'
        data-src={src}
      >
        <ImageOff className='size-4 text-muted-foreground' aria-hidden='true' />
        <span className='line-clamp-2 text-[9px] leading-tight text-muted-foreground'>
          {tt('img.thumb.missing')}
        </span>
      </span>
    )
  }
  return (
    <img
      src={imageUrl(siteId, src, width)}
      alt=''
      aria-hidden='true'
      loading='lazy'
      className={className}
      data-testid='image-thumb'
      data-src={src}
      onError={() => setFailed(true)}
    />
  )
}

export function LibraryView({
  rows,
  siteId,
  lang,
  view,
  selected,
  onToggleSelect,
  onOpen,
}: {
  rows: ImageRow[]
  siteId: string
  lang: Lang
  view: LibraryViewMode
  selected: string[]
  onToggleSelect: (key: string) => void
  onOpen: (key: string) => void
}) {
  return view === 'list' ? (
    <WindowedList rows={rows} siteId={siteId} lang={lang} selected={selected} onToggleSelect={onToggleSelect} onOpen={onOpen} />
  ) : (
    <WindowedGrid rows={rows} siteId={siteId} lang={lang} selected={selected} onToggleSelect={onToggleSelect} onOpen={onOpen} />
  )
}

/* -------------------------------------------------------------------- grid ---- */

function WindowedGrid({
  rows,
  siteId,
  lang,
  selected,
  onToggleSelect,
  onOpen,
}: {
  rows: ImageRow[]
  siteId: string
  lang: Lang
  selected: string[]
  onToggleSelect: (key: string) => void
  onOpen: (key: string) => void
}) {
  const tt = useImageT()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const measure = useScrollMeasure(scrollRef)
  const perRow = columnsFor(measure.width)
  const rowCount = Math.ceil(rows.length / perRow)
  const range = windowRange({
    rowCount,
    rowHeight: CARD_HEIGHT + CARD_GAP,
    scrollTop: measure.scrollTop,
    viewportHeight: measure.height,
  })
  const visible = rows.slice(range.start * perRow, range.end * perRow)

  return (
    <div
      ref={scrollRef}
      className='max-h-[min(72vh,880px)] min-h-40 overflow-y-auto overflow-x-hidden overscroll-contain'
      data-testid='images-grid-scroll'
      data-rows={rows.length}
      data-mounted={visible.length}
      data-columns={perRow}
    >
      <div style={{ height: range.totalHeight || 'auto', position: 'relative' }}>
        <div
          className='grid gap-3 pb-1'
          style={{
            transform: 'translateY(' + range.offsetY + 'px)',
            gridTemplateColumns: 'repeat(' + perRow + ', minmax(0, 1fr))',
          }}
          data-testid='images-grid'
          role='list'
        >
          {visible.map((row) => (
            <ImageCard
              key={row.key}
              row={row}
              siteId={siteId}
              lang={lang}
              tt={tt}
              selected={selected.includes(row.key)}
              onToggleSelect={() => onToggleSelect(row.key)}
              onOpen={() => onOpen(row.key)}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function ImageCard({
  row,
  siteId,
  lang,
  tt,
  selected,
  onToggleSelect,
  onOpen,
}: {
  row: ImageRow
  siteId: string
  lang: Lang
  tt: ReturnType<typeof useImageT>
  selected: boolean
  onToggleSelect: () => void
  onOpen: () => void
}) {
  const problems = row.assessments.filter((one) => one.state === 'problem')
  return (
    <div
      className='relative flex flex-col overflow-hidden rounded-xl border bg-card focus-within:ring-2 focus-within:ring-primary'
      style={{ height: CARD_HEIGHT }}
      data-testid='image-card'
      data-key={row.key}
      data-severity={row.severity}
      role='listitem'
    >
      <label className='absolute end-1.5 top-1.5 z-10 grid place-items-center rounded-md bg-background/90 p-1 shadow-sm'>
        <input
          type='checkbox'
          checked={selected}
          onChange={onToggleSelect}
          aria-label={tt('img.col.select') + ': ' + row.src}
          data-testid='image-card-select'
          className='size-3.5'
        />
      </label>

      <button
        type='button'
        onClick={onOpen}
        className='flex h-full w-full flex-col text-start'
        data-testid='image-card-open'
        aria-label={tt('imgx.sheet.title') + ': ' + row.src}
      >
        <span className='relative grid h-[112px] w-full shrink-0 place-items-center overflow-hidden bg-muted/50'>
          {row.file && !row.file.vector ? (
            <Thumb siteId={siteId} src={row.src} width={320} tt={tt} className='size-full object-cover' />
          ) : (
            <span
              className='grid size-full place-items-center gap-1 bg-muted/60 px-2 text-center'
              data-testid='image-thumb-missing'
              data-src={row.src}
            >
              <ImageOff className='size-5 text-muted-foreground' aria-hidden='true' />
              <span className='line-clamp-2 text-[10px] leading-tight text-muted-foreground'>
                {tt('img.thumb.noFile')}
              </span>
            </span>
          )}
          <span className='absolute start-1.5 top-1.5 flex flex-wrap gap-1'>
            <Badge variant={row.severity === 'problem' ? 'destructive' : 'secondary'} className='text-[10px]'>
              {tt(('img.state.' + row.severity) as 'img.state.ok')}
            </Badge>
            {row.references.length ? (
              <Badge variant='outline' className='gap-0.5 bg-background/90 text-[10px]' data-testid='image-card-shared'>
                <Share2 className='size-2.5' aria-hidden='true' />
                {tt('imgx.shared', { n: row.references.length + 1 })}
              </Badge>
            ) : null}
          </span>
        </span>

        <span className='grid min-w-0 flex-1 content-start gap-1 p-2'>
          <bdi dir='ltr' className='block truncate font-mono text-[11px]' title={row.src}>
            {row.src}
          </bdi>
          <span className='flex flex-wrap items-center gap-1'>
            {row.file ? (
              <Badge variant='outline' className='text-[10px]'>
                <bdi dir='ltr'>{row.file.format}</bdi>
              </Badge>
            ) : null}
            {row.file && row.file.width ? (
              <Badge variant='outline' className='text-[10px] tabular-nums'>
                <bdi dir='ltr'>
                  {row.file.width}×{row.file.height}
                </bdi>
              </Badge>
            ) : null}
            <Badge variant='outline' className='text-[10px] tabular-nums'>
              {row.file ? formatBytes(row.file.bytes, lang) : tt('img.bytes.unknown')}
            </Badge>
            {problems.length ? (
              <Badge variant='destructive' className='text-[10px] tabular-nums'>
                {problems.length}
              </Badge>
            ) : null}
          </span>
          <span className='block truncate text-[10px] text-muted-foreground' dir='auto'>
            {row.altMissing ? tt('img.alt.missing') : row.altEmpty ? tt('img.alt.empty') : row.alt || '—'}
          </span>
          <bdi dir='ltr' className='mt-auto block truncate text-[10px] text-muted-foreground'>
            {pathOf(row.pageUrl) || row.pageUrl}
          </bdi>
        </span>
      </button>
    </div>
  )
}

/* -------------------------------------------------------------------- list ---- */

function WindowedList({
  rows,
  siteId,
  lang,
  selected,
  onToggleSelect,
  onOpen,
}: {
  rows: ImageRow[]
  siteId: string
  lang: Lang
  selected: string[]
  onToggleSelect: (key: string) => void
  onOpen: (key: string) => void
}) {
  const tt = useImageT()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const measure = useScrollMeasure(scrollRef)
  const range = windowRange({
    rowCount: rows.length,
    rowHeight: LIST_HEIGHT,
    scrollTop: measure.scrollTop,
    viewportHeight: measure.height,
  })
  const visible = rows.slice(range.start, range.end)

  return (
    <div
      ref={scrollRef}
      className='max-h-[min(72vh,880px)] min-h-40 overflow-y-auto overflow-x-hidden overscroll-contain'
      data-testid='images-list-scroll'
      data-rows={rows.length}
      data-mounted={visible.length}
    >
      <div style={{ height: range.totalHeight || 'auto', position: 'relative' }}>
        <ul
          style={{ transform: 'translateY(' + range.offsetY + 'px)' }}
          className='divide-y rounded-xl border bg-card'
          data-testid='images-list'
        >
          {visible.map((row) => {
            const problems = row.assessments.filter((one) => one.state === 'problem')
            return (
              <li
                key={row.key}
                className='flex min-w-0 items-center gap-2 px-2'
                style={{ height: LIST_HEIGHT }}
                data-testid='image-row'
                data-key={row.key}
                data-severity={row.severity}
              >
                <input
                  type='checkbox'
                  checked={selected.includes(row.key)}
                  onChange={() => onToggleSelect(row.key)}
                  aria-label={tt('img.col.select') + ': ' + row.src}
                  className='size-3.5 shrink-0'
                />
                <span className='grid size-10 shrink-0 place-items-center overflow-hidden rounded border bg-muted/50'>
                  {row.file && !row.file.vector ? (
                    <Thumb siteId={siteId} src={row.src} width={80} tt={tt} className='size-full object-cover' />
                  ) : (
                    <Images className='size-3.5 text-muted-foreground' aria-hidden='true' />
                  )}
                </span>
                <button
                  type='button'
                  onClick={() => onOpen(row.key)}
                  className='grid min-w-0 flex-1 gap-0.5 text-start'
                  data-testid='image-row-open'
                >
                  <bdi dir='ltr' className='block truncate font-mono text-[11px]'>
                    {row.src}
                  </bdi>
                  <span className='block truncate text-[10px] text-muted-foreground' dir='auto'>
                    {row.altMissing ? tt('img.alt.missing') : row.altEmpty ? tt('img.alt.empty') : row.alt || '—'}
                  </span>
                </button>
                <bdi dir='ltr' className='hidden min-w-0 max-w-48 flex-1 truncate text-[10px] text-muted-foreground sm:block'>
                  {pathOf(row.pageUrl) || row.pageUrl}
                </bdi>
                <span className='hidden w-20 shrink-0 text-end text-[10px] tabular-nums text-muted-foreground md:block'>
                  {row.file ? formatBytes(row.file.bytes, lang) : tt('img.bytes.unknown')}
                </span>
                <span className='flex w-14 shrink-0 justify-end'>
                  {problems.length ? (
                    <Badge variant='destructive' className='text-[10px] tabular-nums'>
                      {problems.length}
                    </Badge>
                  ) : (
                    <Badge variant='secondary' className='text-[10px]'>
                      {tt('img.state.ok')}
                    </Badge>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
