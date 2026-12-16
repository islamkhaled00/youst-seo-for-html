import { ExternalLink, GitBranch, Map, ShieldQuestion } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useInstallations } from '@/hooks/use-api'
import { toApiFailure } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

/**
 * Integrations. GitHub installations are read from the server. robots.txt and sitemap.xml are the
 * product's own public routes and are linked, not summarised into invented numbers. Everything
 * that needs credentials is described as needing them — never shown as connected.
 */
export function IntegrationsFeature() {
  const { lang, t } = useI18n()
  const installations = useInstallations()
  const failure = installations.error ? toApiFailure(installations.error) : null
  const rows = installations.data?.rows || []

  return (
    <div className='grid gap-5'>
      <PageHeader title={t('int.title')} description={t('int.subtitle')} />

      <div className='grid gap-4 lg:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <GitBranch className='size-4' aria-hidden='true' />
              {t('int.github')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {failure ? (
              failure.status === 403 ? (
                <p className='text-sm text-muted-foreground'>{t('int.githubForbidden')}</p>
              ) : (
                <ErrorPanel error={failure} onRetry={() => void installations.refetch()} />
              )
            ) : installations.isLoading ? (
              <LoadingPanel rows={2} />
            ) : rows.length === 0 ? (
              <EmptyPanel title={t('int.githubEmpty')} body={t('int.githubEmptyBody')} />
            ) : (
              <ul className='grid gap-2 text-sm'>
                {rows.map((row, index) => (
                  <li key={String(row.id ?? index)} className='flex items-center justify-between gap-2 border-b pb-2'>
                    <span className='min-w-0 truncate'>
                      {String(row.account || row.accountType || row.id || '—')}
                    </span>
                    <span className='shrink-0 text-xs text-muted-foreground'>
                      {row.createdAt ? formatDate(String(row.createdAt), lang) : '—'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className='mt-3 font-mono text-[10px] text-muted-foreground'>
              <bdi dir='ltr'>GET /api/v1/github/installations</bdi>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <Map className='size-4' aria-hidden='true' />
              robots.txt · sitemap.xml
            </CardTitle>
          </CardHeader>
          <CardContent className='grid gap-3 text-sm'>
            <div className='grid gap-1'>
              <p className='text-muted-foreground'>{t('int.robotsBody')}</p>
              <Button variant='outline' size='sm' className='w-fit' asChild>
                <a href='/robots.txt' target='_blank' rel='noreferrer'>
                  /robots.txt
                  <ExternalLink className='size-3' />
                </a>
              </Button>
            </div>
            <div className='grid gap-1'>
              <p className='text-muted-foreground'>{t('int.sitemapBody')}</p>
              <Button variant='outline' size='sm' className='w-fit' asChild>
                <a href='/sitemap.xml' target='_blank' rel='noreferrer'>
                  /sitemap.xml
                  <ExternalLink className='size-3' />
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className='flex items-start gap-2 py-4 text-xs text-muted-foreground'>
          <ShieldQuestion className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
          <p>{t('int.note')}</p>
        </CardContent>
      </Card>
    </div>
  )
}
