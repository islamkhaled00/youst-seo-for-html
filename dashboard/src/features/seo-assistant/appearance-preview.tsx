/**
 * Search appearance — the draft as a result would show it.
 *
 * Every number on this card is measured, not assumed:
 *   • the title is cut where `recommend.widthPx` (the engine's own per-character width model)
 *     crosses the engine's own `LIMITS.titlePx`, and the card says how wide the full title is;
 *   • the description is judged against the engine's `descMinChars` / `descMaxChars`;
 *   • when the analysis response carries no `measurements.titleWidth`, the card says so instead
 *     of pretending the preview is exact.
 */
import { useAssistantT } from './messages'
import { analysisLimits, cutAtWidth } from './analysis-layer'
import { pathOf } from '@/lib/utils'

export type AppearanceDraft = {
  title?: string
  description?: string
  slug?: string
  url?: string | null
}

export function AppearancePreview({
  draft,
  baseUrl,
  measuredTitleWidth,
}: {
  draft: AppearanceDraft
  baseUrl?: string | null
  /** `measurements.titleWidth` from the analysis response, or null when the engine did not send one. */
  measuredTitleWidth: number | null
}) {
  const tt = useAssistantT()
  const limits = analysisLimits()

  const title = String(draft.title ?? '').trim()
  const description = String(draft.description ?? '').trim()
  const titleCut = cutAtWidth(title, limits.titlePx)
  const slugPath = draft.url ? pathOf(draft.url) : draft.slug ? '/' + String(draft.slug).replace(/^\/+/, '') : ''
  const host = String(baseUrl || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '')

  const descLength = description.length
  const descNote =
    descLength === 0
      ? tt('as.appearance.descShort', { min: limits.descMinChars })
      : descLength < limits.descMinChars
        ? tt('as.appearance.descShort', { min: limits.descMinChars })
        : descLength > limits.descMaxChars
          ? tt('as.appearance.descLong', { max: limits.descMaxChars })
          : tt('as.appearance.descFit', { min: limits.descMinChars, max: limits.descMaxChars })

  return (
    <section
      className='grid gap-3 rounded-xl border bg-card p-4'
      aria-labelledby='as-appearance-title'
      data-testid='assistant-appearance'
      data-title-cut={titleCut.cut ? '1' : '0'}
      data-title-width={measuredTitleWidth ?? ''}
    >
      <div className='grid gap-0.5'>
        <h3 id='as-appearance-title' className='text-sm font-semibold'>
          {tt('as.appearance.title')}
        </h3>
        <p className='text-[11px] text-muted-foreground'>{tt('as.appearance.hint')}</p>
      </div>

      {/* The result itself: the product's neutral card, not a fake Google screenshot. */}
      <div className='grid gap-1 rounded-lg border bg-background p-3' dir='auto'>
        <p className='flex flex-wrap items-baseline gap-1 text-[11px] text-muted-foreground'>
          <bdi dir='ltr'>{host || '—'}</bdi>
          <bdi dir='ltr' className='text-muted-foreground/70'>
            {slugPath || '—'}
          </bdi>
        </p>
        <p className='text-lg leading-snug text-[color:var(--color-primary,#1a0dab)]' data-testid='assistant-appearance-title'>
          {titleCut.text || <span className='text-muted-foreground'>{tt('as.appearance.missing')}</span>}
          {titleCut.cut ? <span aria-hidden='true'> …</span> : null}
        </p>
        <p className='line-clamp-2 text-xs text-muted-foreground' data-testid='assistant-appearance-description'>
          {description || <span>{tt('as.appearance.missing')}</span>}
        </p>
      </div>

      <dl className='grid gap-1 text-[11px] text-muted-foreground' data-testid='assistant-appearance-facts'>
        <div className='flex flex-wrap items-baseline justify-between gap-2'>
          <dt>{tt('as.appearance.titleField')}</dt>
          <dd className='tabular-nums'>
            {tt('as.appearance.chars', { n: title.length })}
            {measuredTitleWidth == null ? (
              <span className='ms-2 text-muted-foreground/80'>{tt('as.appearance.widthUnknown')}</span>
            ) : (
              <span className='ms-2'>
                {tt('as.appearance.width', { px: Math.round(measuredTitleWidth), limit: limits.titlePx })}
              </span>
            )}
          </dd>
        </div>
        <div className='flex flex-wrap items-baseline justify-between gap-2'>
          <dt>{tt('as.appearance.descriptionField')}</dt>
          <dd className='tabular-nums'>
            {tt('as.appearance.chars', { n: descLength })} · {descNote}
          </dd>
        </div>
        <div className='flex flex-wrap items-baseline justify-between gap-2'>
          <dt>{tt('as.appearance.urlField')}</dt>
          <dd className='min-w-0 truncate'>
            <bdi dir='ltr'>{host + slugPath || '—'}</bdi>
          </dd>
        </div>
        <p className={titleCut.cut ? 'text-status-bad' : 'text-status-good'} data-testid='assistant-appearance-verdict'>
          {titleCut.cut ? tt('as.appearance.cut') : tt('as.appearance.fits')}
        </p>
      </dl>
    </section>
  )
}
