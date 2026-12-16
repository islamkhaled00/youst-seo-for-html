import { useI18n } from '@/i18n'
import { useHealth } from '@/hooks/use-api'
import { formatDuration } from '@/lib/format'
import { navSections } from '@/lib/nav'
import { PageHeader } from '@/components/page-header'
import { BrandLockup } from '@/components/brand-mark'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'

const DASHBOARD_VERSION = '0.1.0'

/**
 * About: the approved identity, the founder attribution, the live service state and an honest
 * availability table for every navigation section (real endpoint or explicitly unavailable).
 */
export function AboutFeature() {
  const { lang, t } = useI18n()
  const health = useHealth()
  const live = health.data?.status === 'ok'

  return (
    <div className='grid gap-5'>
      <PageHeader title={t('about.title')} description={t('app.descriptor')} />

      <div className='grid gap-4 lg:grid-cols-[minmax(0,420px)_1fr]'>
        <Card className='overflow-hidden bg-brand-midnight text-brand-starlight'>
          <CardContent className='flex flex-col gap-3 py-5'>
            <BrandLockup width={360} className='h-auto max-w-full self-start' />
            <div className='grid max-w-full gap-0.5'>
              <span className='text-sm font-semibold'>RankMadar · رانك مدار</span>
              <span className='text-xs text-brand-starlight/70'>{t('app.descriptor')}</span>
              <span className='text-xs text-brand-starlight/70' dir='rtl'>
                {t('app.descriptorAr')}
              </span>
            </div>
            <p className='max-w-full text-xs text-brand-teal'>{t('app.tagline')}</p>
            {/* max-w-full: a fit-content block inside items-start would otherwise take its max-content
                width and push the whole page wider than a 390 px viewport */}
            <p className='max-w-full text-[11px] leading-relaxed text-brand-starlight/60'>{t('about.logoNote')}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='text-sm'>{t('about.product')}</CardTitle>
          </CardHeader>
          <CardContent className='grid gap-2 text-sm'>
            <Row label={t('about.product')} value='RankMadar' />
            <Row label={t('about.descriptor')} value={t('app.descriptor')} />
            <Row label={t('about.founder')} value='Eng. Islam Khaled' ltr />
            <Row label={t('about.founder')} value={t('about.founderAr')} />
            <Row label={t('about.version')} value={DASHBOARD_VERSION} ltr />
            <Row label={t('about.engine')} value={t('app.engine')} />
            <Row
              label={t('about.service')}
              value={
                health.isLoading
                  ? t('shell.loading')
                  : health.error
                    ? t('about.serviceDown')
                    : live
                      ? t('about.serviceOk')
                      : t('about.serviceDown')
              }
            />
            {health.data ? (
              <Row label={t('about.uptime')} value={formatDuration(health.data.uptimeSec, lang)} />
            ) : null}
            <p className='mt-1 text-[11px] text-muted-foreground'>
              <bdi dir='ltr'>GET /api/v1/health</bdi>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* min-w-0 on the card and on the scroll box: a 560 px table inside overflow-x-auto must
          scroll inside the card, not give the card a 560 px minimum and widen the viewport */}
      <Card className='min-w-0'>
        <CardHeader>
          <CardTitle className='text-sm'>{t('about.availability')}</CardTitle>
          <p className='text-xs text-muted-foreground'>{t('about.availabilityBody')}</p>
        </CardHeader>
        <CardContent className='min-w-0 overflow-x-auto'>
          <table className='w-full min-w-[560px] text-sm'>
            <thead className='bg-muted/40 text-xs text-muted-foreground'>
              <tr>
                <th className='px-3 py-2 text-start font-medium'>{t('about.section')}</th>
                <th className='px-3 py-2 text-start font-medium'>{t('sites.status')}</th>
                <th className='px-3 py-2 text-start font-medium'>{t('about.endpoint')}</th>
              </tr>
            </thead>
            <tbody>
              {navSections.map((section) => (
                <tr key={section.id} className='border-t'>
                  <td className='px-3 py-2'>{t(section.labelKey)}</td>
                  <td className='px-3 py-2'>
                    {section.available ? (
                      <Badge variant='outline' className='text-status-good'>
                        {t('common.available')}
                      </Badge>
                    ) : (
                      <Badge variant='outline' className='text-muted-foreground'>
                        {t('common.notAvailable')}
                      </Badge>
                    )}
                  </td>
                  <td className='px-3 py-2 font-mono text-[11px] text-muted-foreground'>
                    <bdi dir='ltr'>{section.endpoint}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardContent className='grid gap-1 py-4 text-[11px] text-muted-foreground'>
          <p>{t('about.credits')}</p>
          <p>{t('about.license')}</p>
          <p>{t('app.footer')}</p>
        </CardContent>
      </Card>
    </div>
  )
}

function Row({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className='flex items-start justify-between gap-3'>
      <span className='shrink-0 text-muted-foreground'>{label}</span>
      <span className='min-w-0 truncate text-end'>{ltr ? <bdi dir='ltr'>{value}</bdi> : value}</span>
    </div>
  )
}
