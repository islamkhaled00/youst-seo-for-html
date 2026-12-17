/**
 * One audited page: the row, its findings panel, and the two deep links the row owns.
 *
 * The row never derives a value the API did not send — the score cells print the stored number,
 * a page without one prints "no score", and every finding is the analysis row itself (id, rating,
 * score, state, text, source) with an anchor so the screen can jump straight to it.
 */
import { Link } from '@tanstack/react-router'
import { ChevronDown, ExternalLink, Link2, MoreHorizontal, PenLine, ShieldAlert } from 'lucide-react'
import { useI18n } from '@/i18n'
import type { MessageKey } from '@/i18n/messages'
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
import {
  findingAnchor,
  isScored,
  type AssessmentFinding,
  type ClassifiedPage,
  type TechnicalFinding,
} from './classify'
import { editorHref, scoreTone } from './links'
import { useAuditT } from './messages'
import { ClassBadge, IndexBadge } from './parts'

export function PageRow({
  page,
  siteId,
  expanded,
  activeFinding,
  onToggle,
  onJump,
}: {
  page: ClassifiedPage
  siteId: string | null
  expanded: boolean
  activeFinding: string | null
  onToggle: () => void
  onJump: (pageId: string, key: string) => void
}) {
  const { lang, t } = useI18n()
  const tt = useAuditT()
  const row = page.row
  const seo = row.analysis?.scores.seo ?? null
  const readability = row.analysis?.scores.readability ?? null
  const jumpable = [...page.technical.map((finding) => ({ kind: 'technical' as const, finding })), ...page.findings.filter((f) => f.check.rating === 'bad').map((finding) => ({ kind: 'assessment' as const, finding }))]

  return (
    <>
      <tr
        id={'audit-row-' + row.id}
        className={cn('border-t align-top', expanded && 'bg-muted/30')}
        data-testid='audit-row'
        data-page={row.id}
        data-class={page.cls}
        data-index={page.indexability}
        // the sort keys, so a reader (and the evidence script) can verify the order against the
        // number the API carried instead of parsing a formatted cell
        data-score={seo == null ? '' : seo}
        data-readability={readability == null ? '' : readability}
        data-problems={page.problems}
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

        <td className='px-3 py-2.5'>
          <ClassBadge cls={page.cls} />
        </td>

        <td className='px-3 py-2.5 tabular-nums'>
          {seo == null ? (
            <span className='text-[11px] text-muted-foreground'>{tt('audit.row.noScore')}</span>
          ) : (
            <span className={cn('font-medium', scoreTone(seo))}>{formatNumber(seo, lang)}</span>
          )}
        </td>

        <td className='px-3 py-2.5 tabular-nums'>
          {readability == null ? (
            <span className='text-[11px] text-muted-foreground'>{tt('audit.row.noScore')}</span>
          ) : (
            <span className={scoreTone(readability)}>{formatNumber(readability, lang)}</span>
          )}
        </td>

        <td className='px-3 py-2.5 tabular-nums'>
          <span className={page.bad > 0 ? 'font-medium text-status-bad' : 'text-muted-foreground'}>
            {formatNumber(page.bad, lang)}
          </span>
          {page.technical.length > 0 ? (
            <span className='block text-[11px] text-status-bad/90'>
              +{formatNumber(page.technical.length, lang)} {tt('audit.row.technical')}
            </span>
          ) : null}
          {page.bad > 0 && page.ok > 0 ? (
            <span className='block text-[11px] text-muted-foreground'>
              {formatNumber(page.ok, lang)} {t('assessment.ok')}
            </span>
          ) : null}
        </td>

        <td className='px-3 py-2.5'>
          <IndexBadge value={page.indexability} />
          {row.robots.from !== 'none' && row.robots.state !== 'generated' ? (
            <span className='mt-0.5 block text-[10px] text-muted-foreground'>
              <bdi dir='ltr'>{row.robots.from}</bdi>
            </span>
          ) : null}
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
                  <a href={editorHref(siteId, row.id, lang)} target='_blank' rel='noreferrer'>
                    <PenLine className='size-4' />
                    {tt('audit.row.openEditor')}
                    <ExternalLink className='ms-auto size-3 opacity-60' />
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to='/pages/$pageId' params={{ pageId: row.id }} search={{ site: siteId || undefined }}>
                    {tt('audit.row.openPage')}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <ShieldAlert className='size-4' />
                    {tt('audit.row.jump')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className='max-h-72 w-72 overflow-y-auto'>
                    <DropdownMenuLabel className='text-[11px] font-normal text-muted-foreground'>
                      {tt('audit.row.jumpHint')}
                    </DropdownMenuLabel>
                    {jumpable.length === 0 ? (
                      <DropdownMenuItem disabled>{tt('audit.row.noOpenFinding')}</DropdownMenuItem>
                    ) : (
                      jumpable.map((entry) =>
                        entry.kind === 'technical' ? (
                          <DropdownMenuItem
                            key={'t:' + entry.finding.key}
                            onClick={() => onJump(row.id, entry.finding.key)}
                          >
                            <span className='truncate text-[11px]'>
                              <bdi dir='ltr'>{entry.finding.key}</bdi>
                            </span>
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            key={'a:' + entry.finding.key}
                            onClick={() => onJump(row.id, entry.finding.key)}
                          >
                            <Badge
                              variant='outline'
                              className={cn(
                                'text-[10px]',
                                entry.finding.check.rating === 'bad' ? 'text-status-bad' : 'text-muted-foreground'
                              )}
                            >
                              {entry.finding.check.rating === 'bad' ? t('assessment.bad') : t('assessment.ok')}
                            </Badge>
                            <span className='truncate text-[11px]'>
                              <bdi dir='ltr'>{entry.finding.check.id}</bdi>
                            </span>
                          </DropdownMenuItem>
                        )
                      )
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
            <FindingsPanel page={page} siteId={siteId} activeFinding={activeFinding} onJump={onJump} />
          </td>
        </tr>
      ) : null}
    </>
  )
}

function FindingsPanel({
  page,
  siteId,
  activeFinding,
  onJump,
}: {
  page: ClassifiedPage
  siteId: string | null
  activeFinding: string | null
  onJump: (pageId: string, key: string) => void
}) {
  const { lang } = useI18n()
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
      <div className='grid gap-3'>
        <div className='grid gap-1'>
          <p className='flex flex-wrap items-center gap-2 text-xs font-medium'>
            {tt('audit.findings.why')}
            <ClassBadge cls={page.cls} />
          </p>
          <ul className='grid list-disc gap-1 ps-4 text-[11px] text-muted-foreground'>
            {page.reasons.map((reason) =>
              isRuleId(reason) ? (
                <li key={reason}>{tt(('audit.reason.' + reason) as RuleId)}</li>
              ) : (
                <li key={reason}>
                  <bdi dir='ltr' className='font-mono'>
                    {reason}
                  </bdi>
                </li>
              )
            )}
          </ul>
        </div>

        {page.technical.length > 0 ? (
          <div className='grid gap-1'>
            <p className='text-xs font-medium text-status-bad'>{tt('audit.findings.technical')}</p>
            <ul className='grid gap-1'>
              {page.technical.map((finding) => (
                <TechnicalFindingRow
                  key={finding.key}
                  finding={finding}
                  pageId={row.id}
                  active={activeFinding === finding.key}
                  onJump={onJump}
                />
              ))}
            </ul>
          </div>
        ) : null}

        <div className='grid gap-1'>
          <p className='text-xs font-medium'>
            {tt('audit.findings.problems', { n: formatNumber(bad.length, lang) })}
          </p>
          {bad.length === 0 ? (
            <p className='text-[11px] text-muted-foreground'>{tt('audit.findings.noneBad')}</p>
          ) : (
            <ul className='grid gap-1'>
              {bad.map((finding) => (
                <AssessmentFindingRow
                  key={finding.key}
                  finding={finding}
                  pageId={row.id}
                  active={activeFinding === finding.key}
                  onJump={onJump}
                />
              ))}
            </ul>
          )}
        </div>

        <p className='text-[11px] text-muted-foreground'>
          {tt('audit.findings.good', { n: formatNumber(good, lang) })}
        </p>
      </div>

      <div className='grid gap-3'>
        <p className='text-[11px] text-muted-foreground'>{tt('audit.findings.note')}</p>

        {improve.length > 0 ? (
          <div className='grid gap-1'>
            <p className='text-xs font-medium'>{tt('audit.findings.improve', { n: formatNumber(improve.length, lang) })}</p>
            <ul className='grid gap-1'>
              {improve.map((finding) => (
                <AssessmentFindingRow
                  key={finding.key}
                  finding={finding}
                  pageId={row.id}
                  active={activeFinding === finding.key}
                  onJump={onJump}
                />
              ))}
            </ul>
          </div>
        ) : null}

        {notAssessed.length > 0 ? (
          <div className='grid gap-1'>
            <p className='text-xs font-medium'>
              {tt('audit.findings.notAssessed', { n: formatNumber(notAssessed.length, lang) })}
            </p>
            <ul className='grid gap-1'>
              {notAssessed.map((finding) => (
                <AssessmentFindingRow
                  key={finding.key}
                  finding={finding}
                  pageId={row.id}
                  active={activeFinding === finding.key}
                  onJump={onJump}
                />
              ))}
            </ul>
          </div>
        ) : null}

        {bad.length === 0 && improve.length === 0 && notAssessed.length === 0 ? (
          <p className='text-[11px] text-muted-foreground'>{tt('audit.findings.empty')}</p>
        ) : null}

        <div className='grid gap-2 border-t pt-3 text-[11px] text-muted-foreground'>
          <div className='grid gap-0.5'>
            <span>{tt('audit.findings.analysisMeta')}</span>
            <span>
              <bdi dir='ltr'>{row.analysis?.engine || '—'}</bdi> ·{' '}
              <bdi dir='ltr'>{row.analysis?.language || '—'}</bdi> ·{' '}
              {row.analyzedAt ? formatDateTime(row.analyzedAt, lang) : tt('audit.row.notAnalysed')}
            </span>
          </div>
          {row.analysis?.scoring?.seo ? (
            <div className='grid gap-0.5'>
              <span>{tt('audit.findings.source')}: <bdi dir='ltr'>{row.analysis.scoring.source || '—'}</bdi></span>
              <span>
                counted: <bdi dir='ltr'>{(row.analysis.scoring.seo.counted || []).join(', ') || '—'}</bdi>
              </span>
              <span>
                excluded: <bdi dir='ltr'>{(row.analysis.scoring.seo.excluded || []).join(', ') || '—'}</bdi>
              </span>
            </div>
          ) : null}
          <div className='flex flex-wrap items-center gap-2'>
            <Button variant='outline' size='sm' asChild>
              <a href={editorHref(siteId, row.id, lang)} target='_blank' rel='noreferrer'>
                <PenLine className='size-3' />
                {tt('audit.row.openEditor')}
              </a>
            </Button>
            <span className='text-[10px]'>
              <bdi dir='ltr'>{row.id}</bdi>
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

function TechnicalFindingRow({
  finding,
  pageId,
  active,
  onJump,
}: {
  finding: TechnicalFinding
  pageId: string
  active: boolean
  onJump: (pageId: string, key: string) => void
}) {
  const { lang } = useI18n()
  const tt = useAuditT()
  return (
    <li
      id={findingAnchor(pageId, finding.key)}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-md border px-2 py-1',
        active ? 'border-primary/60 ring-primary/30 ring-2' : 'border-border/60'
      )}
      data-finding={finding.key}
    >
      <bdi dir='ltr' className='font-mono text-[11px]'>
        {finding.key}
      </bdi>
      <Badge variant='outline' className='text-[10px] text-status-bad'>
        {finding.state}
      </Badge>
      <span className='min-w-0 flex-1 text-muted-foreground'>{finding.detail}</span>
      {typeof finding.count === 'number' ? (
        <span className='tabular-nums text-muted-foreground'>{formatNumber(finding.count, lang)}</span>
      ) : null}
      <JumpButton pageId={pageId} findingKey={finding.key} onJump={onJump} label={tt('audit.findings.jump')} />
    </li>
  )
}

function AssessmentFindingRow({
  finding,
  pageId,
  active,
  onJump,
}: {
  finding: AssessmentFinding
  pageId: string
  active: boolean
  onJump: (pageId: string, key: string) => void
}) {
  const { lang, t } = useI18n()
  const tt = useAuditT()
  const check = finding.check
  return (
    <li
      id={findingAnchor(pageId, finding.key)}
      className={cn(
        'grid gap-1 rounded-md border px-2 py-1 text-[11px]',
        active ? 'border-primary/60 ring-primary/30 ring-2' : 'border-border/60'
      )}
      data-finding={finding.key}
    >
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant='outline' className='text-[10px] text-muted-foreground'>
          {finding.kind === 'seo' ? 'seo' : 'readability'}
        </Badge>
        <bdi dir='ltr' className='font-mono'>
          {check.id}
        </bdi>
        {check.rating ? (
          <Badge
            variant='outline'
            className={cn(
              'text-[10px]',
              check.rating === 'bad'
                ? 'text-status-bad'
                : check.rating === 'good'
                  ? 'text-status-good'
                  : 'text-status-warning'
            )}
          >
            {t(('assessment.' + check.rating) as MessageKey)}
          </Badge>
        ) : null}
        <span className='tabular-nums text-muted-foreground'>
          {check.score == null ? '—' : formatNumber(check.score, lang)}
        </span>
        {check.state ? <span className='text-muted-foreground'>({check.state})</span> : null}
        <JumpButton pageId={pageId} findingKey={finding.key} onJump={onJump} label={tt('audit.findings.jump')} />
      </div>
      {check.text ? <p className='text-muted-foreground'>{check.text}</p> : null}
      {check.source ? (
        <p className='text-[10px] text-muted-foreground'>
          {tt('audit.findings.source')}: <bdi dir='ltr'>{check.source}</bdi>
        </p>
      ) : null}
    </li>
  )
}

const RULE_IDS = ['no_analysis', 'no_score', 'bad_assessment', 'low_score', 'ok_score', 'good_score'] as const
type RuleId = 'audit.reason.no_analysis' | 'audit.reason.no_score' | 'audit.reason.bad_assessment' | 'audit.reason.low_score' | 'audit.reason.ok_score' | 'audit.reason.good_score'

/** A reason is either one of the six rules or the key of a technical finding (printed verbatim). */
function isRuleId(reason: string): reason is (typeof RULE_IDS)[number] {
  return (RULE_IDS as readonly string[]).includes(reason)
}

/** Rewrites the URL to this finding, so the address bar is the shareable link. */
function JumpButton({
  pageId,
  findingKey,
  onJump,
  label,
}: {
  pageId: string
  findingKey: string
  onJump: (pageId: string, key: string) => void
  label: string
}) {
  return (
    <Button
      variant='ghost'
      size='sm'
      className='h-6 px-1 text-[10px] text-muted-foreground'
      onClick={() => onJump(pageId, findingKey)}
      aria-label={label}
      title={label}
      data-testid='audit-finding-link'
    >
      <Link2 className='size-3' />
    </Button>
  )
}
