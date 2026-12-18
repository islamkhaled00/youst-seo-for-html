import { Link } from '@tanstack/react-router'
import { ExternalLink, History, PenLine } from 'lucide-react'
import { useI18n } from '@/i18n'
import { usePage } from '@/hooks/use-api'
import { useSetBreadcrumbTail } from '@/context/breadcrumb-store'
import { formatDate, formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { PageHeader, StatCard } from '@/components/page-header'
import { ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

type ResolvedField = { value?: string | null; state?: string; from?: string }

type ResolvedShape = {
  title?: ResolvedField
  description?: ResolvedField
  canonical?: ResolvedField
  robots?: ResolvedField
  provenance?: Record<string, { state?: string; from?: string }>
}

/**
 * One stored page record, plus the metadata the server resolves for it. The `state`/`from` of a
 * resolved field are shown as-is: an inherited template value is never presented as a page edit.
 */
export function PageDetailFeature({ siteId, pageId }: { siteId: string | null; pageId: string }) {
  const { lang, t } = useI18n()
  const page = usePage(siteId, pageId)
  const record = page.data?.record
  const resolved = (page.data?.resolved || null) as ResolvedShape | null

  useSetBreadcrumbTail([{ label: record?.title || pageId }], [record?.title, pageId])

  const seo = record?.analysis?.scores?.seo
  const readability = record?.analysis?.scores?.readability
  const findings = (record?.analysis?.seo?.length || 0) + (record?.analysis?.readability?.length || 0)

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={record?.title || t('page.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
            <bdi dir='ltr'>{pathOf(record?.url) || pageId}</bdi>
            {record?.analysisStale ? (
              <Badge variant='outline' className='text-status-warning'>
                {t('common.stale')}
              </Badge>
            ) : null}
          </span>
        }
        actions={
          <>
            <Button variant='outline' size='sm' asChild>
              <Link to='/pages' search={{ site: siteId || undefined }}>
                {t('nav.pages')}
              </Link>
            </Button>
            <Button variant='outline' size='sm' asChild>
              <Link to='/revisions' search={{ site: siteId || undefined, page: pageId }}>
                <History className='size-4' />
                {t('nav.revisions')}
              </Link>
            </Button>
            <Button size='sm' asChild>
              <Link to='/studio/$siteId/$pageId' params={{ siteId: siteId as string, pageId }}>
                <PenLine className='size-4' />
                {t('nav.studio')}
              </Link>
            </Button>
            <Button variant='outline' size='sm' asChild>
              <Link to='/editor' search={{ site: siteId || undefined, page: pageId }}>
                <PenLine className='size-4' />
                {t('page.openEditor')}
              </Link>
            </Button>
          </>
        }
      />

      {!siteId ? (
        <ErrorPanel error={{ status: 0, code: 'NO_SITE', message: t('pages.selectSite'), network: false }} />
      ) : page.isLoading ? (
        <LoadingPanel rows={5} />
      ) : page.error ? (
        <ErrorPanel error={page.error} onRetry={() => void page.refetch()} />
      ) : record ? (
        <>
          <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
            <StatCard
              label={t('common.seoScore')}
              value={seo === undefined || seo === null ? '—' : formatNumber(seo, lang)}
            />
            <StatCard
              label={t('common.readability')}
              value={readability === undefined || readability === null ? '—' : formatNumber(readability, lang)}
            />
            <StatCard label={t('common.issues')} value={formatNumber(findings, lang)} />
            <StatCard label={t('common.version')} value={formatNumber(record.version, lang)} />
          </div>

          <div className='grid gap-4 lg:grid-cols-2'>
            <section className='rounded-xl border bg-card p-4'>
              <h2 className='text-sm font-semibold'>{t('page.metadata')}</h2>
              <dl className='mt-3 grid gap-2 text-sm'>
                <Row label={t('page.seoTitle')} value={record.title} />
                <Row label={t('page.metaDescription')} value={record.description} />
                <Row label={t('page.slug')} value={record.slug} />
                <Row label={t('common.url')} value={pathOf(record.url)} ltr />
                <Row label={t('common.updated')} value={formatDate(record.modifiedAt, lang)} />
                <Row label={t('common.id')} value={record.id} ltr />
              </dl>
            </section>

            <section className='rounded-xl border bg-card p-4'>
              <h2 className='text-sm font-semibold'>{t('page.resolved')}</h2>
              {resolved ? (
                <dl className='mt-3 grid gap-2 text-sm'>
                  <Row label={t('page.seoTitle')} value={resolved.title?.value || null} provenance={resolved.title} />
                  <Row
                    label={t('page.metaDescription')}
                    value={resolved.description?.value || null}
                    provenance={resolved.description}
                  />
                  <Row label={t('page.canonical')} value={resolved.canonical?.value || null} ltr />
                  <Row label={t('page.noindex')} value={resolved.robots?.value || null} ltr />
                </dl>
              ) : (
                <p className='mt-3 text-sm text-muted-foreground'>{t('common.empty')}</p>
              )}
            </section>
          </div>

          <section className='rounded-xl border bg-card p-4'>
            <h2 className='text-sm font-semibold'>{t('page.analysis')}</h2>
            {record.analysis ? (
              <div className='mt-2 grid gap-2 text-sm'>
                <p className='text-muted-foreground'>
                  {t('common.lastAnalysed')}: {formatDate(record.analysis.at, lang)}
                  {record.analysis.engine ? (
                    <>
                      {' · '}
                      <bdi dir='ltr'>{record.analysis.engine}</bdi>
                    </>
                  ) : null}
                </p>
                <div className='flex flex-wrap gap-1.5'>
                  {(record.analysis.seo || []).slice(0, 12).map((f) => (
                    <Badge key={'seo-' + f.id} variant='outline' className='font-mono text-[10px]'>
                      {f.id}:{f.rating || f.state || '—'}
                    </Badge>
                  ))}
                  {(record.analysis.readability || []).slice(0, 6).map((f) => (
                    <Badge key={'rd-' + f.id} variant='outline' className='font-mono text-[10px]'>
                      {f.id}:{f.rating || f.state || '—'}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              <p className='mt-2 text-sm text-muted-foreground'>{t('page.noAnalysis')}</p>
            )}
          </section>

          <p className='flex items-center gap-1 text-[11px] text-muted-foreground'>
            <ExternalLink className='size-3' />
            {t('page.editorHint')}
          </p>
        </>
      ) : null}
    </div>
  )
}

function Row({
  label,
  value,
  ltr,
  provenance,
}: {
  label: string
  value: string | null | undefined
  ltr?: boolean
  provenance?: { state?: string; from?: string }
}) {
  return (
    <div className='flex items-start justify-between gap-3'>
      <dt className='shrink-0 text-muted-foreground'>{label}</dt>
      <dd className='min-w-0 text-end'>
        <span className='truncate'>
          {ltr ? <bdi dir='ltr'>{value || '—'}</bdi> : value || '—'}
        </span>
        {provenance?.state ? (
          <span className='ms-2 font-mono text-[10px] text-muted-foreground'>
            <bdi dir='ltr'>
              {provenance.state}
              {provenance.from ? ' · ' + provenance.from : ''}
            </bdi>
          </span>
        ) : null}
      </dd>
    </div>
  )
}
