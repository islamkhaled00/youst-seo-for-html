/**
 * One audited page: the row (three axes, three chips) and the findings panel it opens.
 *
 * The row never derives a value the API did not send: the score cells print the stored number, a
 * page without one says so, and the chips are the three separate answers —
 *
 *   content analysis   Not analysed · No score · Bad band (≤ 40) · Ok band (41–70) · Good band (≥ 71)
 *   indexing directive noindex · indexable · no directive stored
 *   technical issues   the validators' findings (JSON-LD, hreflang) or "no structural defect"
 *
 * A page that was never analysed *and* carries `noindex` therefore shows both facts at once, and the
 * panel lists a finding under each axis with what was discovered, where it lives, and the actions
 * this build can really perform.
 */
import { Link } from '@tanstack/react-router'
import { ChevronDown, ExternalLink, Link2, MoreHorizontal, PenLine, Play, Wrench } from 'lucide-react'
import { useI18n } from '@/i18n'
import { formatDateTime, formatNumber } from '@/lib/format'
import { cn, pathOf } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { findingAnchor, isScored, type AssessmentFinding, type ClassifiedPage } from './classify'
import { previewAssessment, previewDirective, previewTechnical, previewAnalysis, whereFor, type FixPreview } from './fixes'
import { scoreTone } from './links'
import { useAuditT } from './messages'
import { AnalysisBadge, AxisHeading, IndexBadge, TechnicalChip } from './parts'

export type PreviewRequest = { page: ClassifiedPage; preview: FixPreview }

export function PageRow({
  page,
  siteId,
  expanded,
  activeFinding,
  analysisBusy,
  onToggle,
  onJump,
  onAnalyse,
  onPreview,
}: {
  page: ClassifiedPage
  siteId: string | null
  expanded: boolean
  activeFinding: string | null
  analysisBusy: boolean
  onToggle: () => void
  onJump: (pageId: string, key: string) => void
  onAnalyse: (page: ClassifiedPage) => void
  onPreview: (request: PreviewRequest) => void
}) {
  const { lang, t } = useI18n()
  const tt = useAuditT()
  const row = page.row
  const seo = row.analysis?.scores.seo ?? null
  const readability = row.analysis?.scores.readability ?? null
  const chip = page.analysisState === 'scored' ? page.band ?? 'unanalysed' : page.analysisState
  const jumpable = [
    ...page.directives.map((finding) => ({ kind: 'directive' as const, key: finding.key })),
    ...page.technical.map((finding) => ({ kind: 'technical' as const, key: finding.key })),
    ...page.findings
      .filter((finding) => finding.check.rating === 'bad')
      .map((finding) => ({ kind: 'assessment' as const, key: finding.key })),
  ]

  return (
    <>
      <tr
        id={'audit-row-' + row.id}
        className={cn('border-t align-top', expanded && 'bg-muted/30')}
        data-testid='audit-row'
        data-page={row.id}
        data-analysis={page.analysisState}
        data-band={page.band ?? ''}
        data-index={page.indexability}
        // the sort keys, so a reader (and the evidence script) can verify the order against the
        // number the API carried instead of parsing a formatted cell
        data-score={seo == null ? '' : seo}
        data-readability={readability == null ? '' : readability}
        data-problems={page.problems}
        data-technical={page.technical.length}
        data-analysed={row.analyzedAt || ''}
      >
        <td className='max-w-80 px-3 py-2.5'>
          <div className='grid gap-0.5'>
            <Link
              to='/pages/$pageId'
              params={{ pageId: row.id }}
              search={{ site: siteId || undefined }}
              className='truncate font-medium hover:underline'
              data-testid='audit-page-link'
            >
              {row.title.value || tt('audit.row.noTitle')}
            </Link>
            <span className='truncate text-[11px] text-muted-foreground'>
              <bdi dir='ltr'>{pathOf(row.url) || row.id}</bdi>
            </span>
            <span className='mt-0.5 flex flex-wrap items-center gap-1'>
              {row.stale ? (
                <Badge variant='outline' className='text-[10px] text-status-warning'>
                  {tt('audit.row.stale')}
                </Badge>
              ) : null}
              {row.locale ? (
                <Badge variant='outline' className='text-[10px] text-muted-foreground'>
                  <bdi dir='ltr'>{row.locale}</bdi>
                </Badge>
              ) : null}
            </span>
          </div>
        </td>

        {/* axis 1 — content analysis: the state, and the number when there is one */}
        <td className='px-3 py-2.5' data-cell='analysis'>
          <div className='grid gap-1'>
            <AnalysisBadge value={chip} />
            <span className='tabular-nums text-[11px]'>
              {seo == null ? (
                <span className='text-muted-foreground'>{tt('audit.row.noScore')}</span>
              ) : (
                <span className={cn('font-medium', scoreTone(seo))}>{formatNumber(seo, lang)}</span>
              )}
            </span>
          </div>
        </td>

        <td className='px-3 py-2.5 tabular-nums'>
          {readability == null ? (
            <span className='text-[11px] text-muted-foreground'>{tt('audit.row.noScore')}</span>
          ) : (
            <span className={scoreTone(readability)}>{formatNumber(readability, lang)}</span>
          )}
        </td>

        {/* the findings the analysis itself rated — never the directive, never the validators */}
        <td className='px-3 py-2.5 tabular-nums' data-cell='findings'>
          <span className={page.bad > 0 ? 'font-medium text-status-bad' : 'text-muted-foreground'}>
            {formatNumber(page.bad, lang)}
          </span>
          {page.bad > 0 && page.ok > 0 ? (
            <span className='block text-[11px] text-muted-foreground'>
              {formatNumber(page.ok, lang)} {t('assessment.ok')}
            </span>
          ) : null}
        </td>

        {/* axis 2 + 3 — the directive, then the structural defects, as separate chips */}
        <td className='px-3 py-2.5' data-cell='index'>
          <div className='grid gap-1'>
            <IndexBadge value={page.indexability} />
            {row.robots.from !== 'none' && row.robots.state !== 'generated' && page.indexability !== 'unstated' ? (
              <span className='text-[10px] text-muted-foreground'>
                <bdi dir='ltr'>{row.robots.from}</bdi>
              </span>
            ) : null}
          </div>
        </td>

        <td className='px-3 py-2.5' data-cell='technical'>
          <TechnicalChip count={page.technical.length} />
        </td>

        <td className='whitespace-nowrap px-3 py-2.5 text-[11px] text-muted-foreground'>
          {row.analyzedAt ? formatDateTime(row.analyzedAt, lang) : tt('audit.row.notAnalysed')}
        </td>

        <td className='px-3 py-2.5'>
          <div className='flex items-center justify-end gap-1'>
            <Button
              variant='ghost'
              size='sm'
              onClick={onToggle}
              aria-expanded={expanded}
              aria-controls={'audit-findings-' + row.id}
              data-testid='audit-row-findings'
            >
              <span className='hidden sm:inline'>{expanded ? tt('audit.row.hide') : tt('audit.row.details')}</span>
              <ChevronDown className={cn('size-3', expanded && 'rotate-180')} />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant='ghost' size='sm' aria-label={tt('audit.row.moreActions')} data-testid='audit-row-actions'>
                  <MoreHorizontal className='size-4' />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-64'>
                <DropdownMenuItem asChild>
                  {siteId ? (
                    <Link
                      to='/studio/$siteId/$pageId'
                      params={{ siteId, pageId: row.id }}
                      data-testid='audit-row-studio'
                    >
                      <PenLine className='size-4' />
                      {tt('audit.row.openStudio')}
                      <ExternalLink className='ms-auto size-3 opacity-60' />
                    </Link>
                  ) : (
                    <Link to='/pages/$pageId' params={{ pageId: row.id }}>
                      <PenLine className='size-4' />
                      {tt('audit.row.openStudio')}
                    </Link>
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to='/pages/$pageId' params={{ pageId: row.id }} search={{ site: siteId || undefined }}>
                    {tt('audit.row.openPage')}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onAnalyse(page)}
                  disabled={!siteId || analysisBusy}
                  data-testid='audit-row-analyse'
                >
                  <Play className='size-4' />
                  {analysisBusy ? tt('audit.action.analysing') : tt('audit.action.analyse')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Wrench className='size-4' />
                    {tt('audit.row.jump')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className='max-h-72 w-72 overflow-y-auto'>
                    <DropdownMenuLabel className='text-[11px] font-normal text-muted-foreground'>
                      {tt('audit.row.jumpHint')}
                    </DropdownMenuLabel>
                    {jumpable.length === 0 ? (
                      <DropdownMenuItem disabled>{tt('audit.row.noOpenFinding')}</DropdownMenuItem>
                    ) : (
                      jumpable.map((entry) => (
                        <DropdownMenuItem key={entry.kind + ':' + entry.key} onClick={() => onJump(row.id, entry.key)}>
                          <span className='truncate text-[11px]'>
                            <bdi dir='ltr'>{entry.key}</bdi>
                          </span>
                        </DropdownMenuItem>
                      ))
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </td>
      </tr>
      {expanded ? (
        <tr className='border-t bg-muted/20'>
          <td colSpan={8} className='px-3 py-3'>
            <FindingsPanel
              page={page}
              siteId={siteId}
              activeFinding={activeFinding}
              analysisBusy={analysisBusy}
              onJump={onJump}
              onAnalyse={onAnalyse}
              onPreview={onPreview}
            />
          </td>
        </tr>
      ) : null}
    </>
  )
}

/** The three axes, each with its own heading, its own findings, and its own honest actions. */
function FindingsPanel({
  page,
  siteId,
  activeFinding,
  analysisBusy,
  onJump,
  onAnalyse,
  onPreview,
}: {
  page: ClassifiedPage
  siteId: string | null
  activeFinding: string | null
  analysisBusy: boolean
  onJump: (pageId: string, key: string) => void
  onAnalyse: (page: ClassifiedPage) => void
  onPreview: (request: PreviewRequest) => void
}) {
  const { lang, t } = useI18n()
  const tt = useAuditT()
  const row = page.row
  const bad = page.findings.filter((finding) => finding.check.rating === 'bad')
  const improve = page.findings.filter((finding) => finding.check.rating === 'ok' && isScored(finding.check))
  const notAssessed = page.findings.filter(
    (finding) => finding.check.rating !== 'bad' && (finding.check.rating !== 'ok' || !isScored(finding.check))
  )
  const good = [...(row.analysis?.seo ?? []), ...(row.analysis?.readability ?? [])].filter(
    (check) => check.rating === 'good'
  ).length

  return (
    <div id={'audit-findings-' + row.id} className='grid gap-4 lg:grid-cols-2'>
      <div className='grid gap-4'>
        {/* -------------------------------------------------- axis 1: content analysis */}
        <section className='grid gap-2' data-testid='audit-axis-analysis'>
          <AxisHeading
            label={tt('audit.axis.analysis')}
            note={tt('audit.analysis.note')}
            testId='audit-axis-analysis-heading'
          />

          {page.analysisState !== 'scored' ? (
            <FindingItem
              findingKey={page.analysisState === 'unanalysed' ? 'no_analysis' : 'no_score'}
              what={
                page.analysisState === 'unanalysed'
                  ? tt('audit.finding.noAnalysis')
                  : tt('audit.finding.noScore')
              }
              where={whereFor(page, 'analysis', page.analysisState === 'unanalysed' ? 'no_analysis' : 'no_score')}
              tone='text-status-warning'
              pageId={row.id}
              active={activeFinding === (page.analysisState === 'unanalysed' ? 'no_analysis' : 'no_score')}
              onJump={onJump}
              onAnalyse={() => onAnalyse(page)}
              analyseLabel={analysisBusy ? tt('audit.action.analysing') : tt('audit.action.analyse')}
              analyseBusy={analysisBusy}
              onPreview={siteId ? () => onPreview({ page, preview: previewAnalysis(siteId, page) }) : undefined}
              siteId={siteId}
            />
          ) : null}

          <div className='grid gap-1'>
            <p className='text-[11px] font-medium'>{tt('audit.findings.problems', { n: formatNumber(bad.length, lang) })}</p>
            {bad.length === 0 ? (
              <p className='text-[11px] text-muted-foreground'>{tt('audit.findings.noneBad')}</p>
            ) : (
              <ul className='grid gap-1'>
                {bad.map((finding) => (
                  <FindingItem
                    key={finding.key}
                    as='li'
                    findingKey={finding.key}
                    what={assessmentWhat(finding, t('assessment.bad'))}
                    where={whereFor(page, 'analysis', finding.key)}
                    extra={finding.check.text || undefined}
                    pageId={row.id}
                    active={activeFinding === finding.key}
                    onJump={onJump}
                    onPreview={() => onPreview({ page, preview: previewAssessment(page, finding.key, 'bad') })}
                    siteId={siteId}
                  />
                ))}
              </ul>
            )}
          </div>

          <p className='text-[11px] text-muted-foreground'>
            {tt('audit.findings.good', { n: formatNumber(good, lang) })} ·{' '}
            {tt('audit.findings.improve', { n: formatNumber(improve.length, lang) })} ·{' '}
            {tt('audit.findings.notAssessed', { n: formatNumber(notAssessed.length, lang) })}
          </p>
          <p className='text-[11px] text-muted-foreground'>{tt('audit.findings.note')}</p>
        </section>
      </div>

      <div className='grid gap-4'>
        {/* -------------------------------------------------- axis 2: indexing directives */}
        <section className='grid gap-2' data-testid='audit-axis-directives'>
          <AxisHeading
            label={tt('audit.axis.directives')}
            note={tt('audit.directive.note')}
            testId='audit-axis-directives-heading'
          />
          <div className='flex flex-wrap items-center gap-2'>
            <IndexBadge value={page.indexability} />
            <span className='text-[11px] text-muted-foreground'>
              {row.robots.value ? <bdi dir='ltr'>{row.robots.value}</bdi> : tt('audit.directive.none')}
            </span>
          </div>
          {page.directives.length === 0 ? (
            <p className='text-[11px] text-muted-foreground' data-testid='audit-directive-clean'>
              {tt('audit.directive.clean')}
            </p>
          ) : (
            <ul className='grid gap-1'>
              {page.directives.map((finding) => (
                <FindingItem
                  key={finding.key}
                  as='li'
                  findingKey={finding.key}
                  what={tt('audit.finding.noindex', { value: finding.value })}
                  where={whereFor(page, 'directive', finding.key)}
                  tone='text-status-bad'
                  pageId={row.id}
                  active={activeFinding === finding.key}
                  onJump={onJump}
                  onPreview={siteId ? () => onPreview({ page, preview: previewDirective(siteId, page) }) : undefined}
                  siteId={siteId}
                />
              ))}
            </ul>
          )}
        </section>

        {/* -------------------------------------------------- axis 3: technical issues */}
        <section className='grid gap-2' data-testid='audit-axis-technical'>
          <AxisHeading
            label={tt('audit.axis.technical')}
            note={tt('audit.tech.note')}
            testId='audit-axis-technical-heading'
          />
          {page.technical.length === 0 ? (
            <p className='text-[11px] text-muted-foreground' data-testid='audit-technical-none'>
              {tt('audit.tech.empty')}
            </p>
          ) : (
            <ul className='grid gap-1'>
              {page.technical.map((finding) => (
                <FindingItem
                  key={finding.key}
                  as='li'
                  findingKey={finding.key}
                  what={finding.key + ' · ' + finding.state + ' — ' + finding.detail}
                  where={whereFor(page, 'technical', finding.key)}
                  tone='text-status-bad'
                  pageId={row.id}
                  active={activeFinding === finding.key}
                  onJump={onJump}
                  onPreview={
                    siteId ? () => onPreview({ page, preview: previewTechnical(page, finding.key) }) : undefined
                  }
                  siteId={siteId}
                />
              ))}
            </ul>
          )}
        </section>

        <div className='grid gap-0.5 border-t pt-3 text-[11px] text-muted-foreground'>
          <span>{tt('audit.findings.analysisMeta')}</span>
          <span>
            <bdi dir='ltr'>{row.analysis?.engine || '—'}</bdi> · <bdi dir='ltr'>{row.analysis?.language || '—'}</bdi> ·{' '}
            {row.analyzedAt ? formatDateTime(row.analyzedAt, lang) : tt('audit.row.notAnalysed')}
          </span>
          <span>
            <bdi dir='ltr'>{row.id}</bdi>
          </span>
        </div>
      </div>
    </div>
  )
}

/** One finding: what was discovered, where, and the actions this build can really perform. */
function FindingItem({
  findingKey,
  what,
  where,
  extra,
  tone,
  pageId,
  active,
  as = 'div',
  siteId,
  onJump,
  onAnalyse,
  analyseLabel,
  analyseBusy,
  onPreview,
}: {
  findingKey: string
  what: string
  where: string
  extra?: string
  tone?: string
  pageId: string
  active: boolean
  as?: 'div' | 'li'
  siteId: string | null
  onJump: (pageId: string, key: string) => void
  onAnalyse?: () => void
  analyseLabel?: string
  analyseBusy?: boolean
  onPreview?: () => void
}) {
  const tt = useAuditT()
  const Wrapper = as === 'li' ? 'li' : 'div'
  return (
    <Wrapper
      id={findingAnchor(pageId, findingKey)}
      className={cn(
        'grid gap-1 rounded-md border px-2 py-1.5 text-[11px]',
        active ? 'border-primary/60 ring-primary/30 ring-2' : 'border-border/60'
      )}
      data-finding={findingKey}
      data-testid='audit-finding'
    >
      <div className='grid gap-0.5'>
        <span className='text-[10px] uppercase tracking-wide text-muted-foreground'>{tt('audit.finding.what')}</span>
        <p className={cn('font-medium', tone)} data-testid='audit-finding-what'>
          <bdi dir='ltr'>{what}</bdi>
        </p>
        {extra ? <p className='text-muted-foreground'>{extra}</p> : null}
      </div>
      <div className='grid gap-0.5'>
        <span className='text-[10px] uppercase tracking-wide text-muted-foreground'>{tt('audit.finding.where')}</span>
        <p className='break-words text-muted-foreground' data-testid='audit-finding-where'>
          <bdi dir='ltr'>{where}</bdi>
        </p>
      </div>
      <div className='flex flex-wrap items-center gap-1'>
        <span className='text-[10px] uppercase tracking-wide text-muted-foreground'>{tt('audit.finding.actions')}</span>
        {onAnalyse ? (
          <Button
            size='sm'
            variant='outline'
            className='h-6 px-1.5 text-[10px]'
            onClick={onAnalyse}
            disabled={analyseBusy}
            data-testid='audit-finding-analyse'
          >
            <Play className='size-3' aria-hidden='true' />
            {analyseLabel || tt('audit.action.analyse')}
          </Button>
        ) : null}
        {siteId ? (
          <Button size='sm' variant='outline' className='h-6 px-1.5 text-[10px]' asChild>
            <Link to='/studio/$siteId/$pageId' params={{ siteId, pageId }} data-testid='audit-finding-open'>
              <ExternalLink className='size-3' aria-hidden='true' />
              {tt('audit.action.open')}
            </Link>
          </Button>
        ) : null}
        {onPreview ? (
          <Button
            size='sm'
            variant='outline'
            className='h-6 px-1.5 text-[10px]'
            onClick={onPreview}
            data-testid='audit-finding-preview'
          >
            <Wrench className='size-3' aria-hidden='true' />
            {tt('audit.action.preview')}
          </Button>
        ) : null}
        <Button
          variant='ghost'
          size='sm'
          className='h-6 px-1 text-[10px] text-muted-foreground'
          onClick={() => onJump(pageId, findingKey)}
          aria-label={tt('audit.findings.jump')}
          title={tt('audit.findings.jump')}
          data-testid='audit-finding-link'
        >
          <Link2 className='size-3' />
        </Button>
      </div>
    </Wrapper>
  )
}

/** `seo/links · rated bad · score 12` — the check id, its rating and its number, in one line. */
function assessmentWhat(finding: AssessmentFinding, rating: string): string {
  const check = finding.check
  const score = check.score == null ? '—' : String(check.score)
  return finding.key + ' · ' + rating + (check.state ? ' (' + check.state + ')' : '') + ' · ' + score
}
