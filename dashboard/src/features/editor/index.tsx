import { Link } from '@tanstack/react-router'
import { ExternalLink, PenLine } from 'lucide-react'
import { useI18n } from '@/i18n'
import { usePage } from '@/hooks/use-api'
import { useSiteContext } from '@/context/site-provider'
import { pathOf } from '@/lib/utils'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * The SEO editor is a real, standalone product surface at /editor. The dashboard does not
 * re-implement it and does not pretend to embed it: it carries the selected context and links
 * out, so the editor keeps its own save/analyse contract.
 */
export function EditorFeature({ siteId, pageId }: { siteId: string | null; pageId: string | null }) {
  const { lang, t } = useI18n()
  const { site } = useSiteContext()
  const page = usePage(siteId, pageId)

  const editorHref = (language: 'ar' | 'en') => '/editor?lang=' + language
  const record = page.data?.record

  return (
    <div className='grid gap-5'>
      <PageHeader title={t('editor.title')} description={t('editor.subtitle')} />

      <div className='grid gap-4 lg:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle className='text-sm'>{t('editor.selected')}</CardTitle>
          </CardHeader>
          <CardContent className='grid gap-2 text-sm'>
            {siteId ? (
              <>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground'>{t('common.site')}</span>
                  <span className='truncate'>{site?.name || siteId}</span>
                </div>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground'>{t('common.url')}</span>
                  <span className='min-w-0 truncate text-xs'>
                    <bdi dir='ltr'>{site?.baseUrl || '—'}</bdi>
                  </span>
                </div>
                {pageId ? (
                  <>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-muted-foreground'>{t('page.title')}</span>
                      <span className='min-w-0 truncate'>
                        {page.isLoading ? t('shell.loading') : record?.title || pageId}
                      </span>
                    </div>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-muted-foreground'>{t('pages.path')}</span>
                      <span className='min-w-0 truncate text-xs'>
                        <bdi dir='ltr'>{pathOf(record?.url) || '—'}</bdi>
                      </span>
                    </div>
                  </>
                ) : (
                  <p className='text-muted-foreground'>{t('editor.noContext')}</p>
                )}
              </>
            ) : (
              <p className='text-muted-foreground'>{t('pages.selectSiteBody')}</p>
            )}
            {pageId ? (
              <Button variant='link' size='sm' className='justify-start px-0' asChild>
                <Link to='/pages/$pageId' params={{ pageId }} search={{ site: siteId || undefined }}>
                  {t('nav.pages')}
                </Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='text-sm'>{t('editor.open')}</CardTitle>
          </CardHeader>
          <CardContent className='grid gap-3 text-sm'>
            <p className='text-muted-foreground'>{t('editor.langNote')}</p>
            <div className='flex flex-wrap gap-2'>
              <Button asChild data-testid='open-editor'>
                <a href={editorHref(lang === 'ar' ? 'ar' : 'en')} target='_blank' rel='noreferrer'>
                  <PenLine className='size-4' />
                  {t('editor.open')}
                  <ExternalLink className='size-3' />
                </a>
              </Button>
              <Button variant='outline' asChild>
                <a href={editorHref(lang === 'ar' ? 'en' : 'ar')} target='_blank' rel='noreferrer'>
                  {lang === 'ar' ? t('shell.english') : t('shell.arabic')}
                </a>
              </Button>
            </div>
            <p className='text-[11px] text-muted-foreground'>
              <bdi dir='ltr'>GET /api/v1/websites/:id/pages/:pid · PUT /api/v1/websites/:id/pages/:pid</bdi>
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
