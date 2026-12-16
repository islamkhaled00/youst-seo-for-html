import { Monitor, Palette } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useTheme } from '@/context/theme-provider'
import { useLayout } from '@/context/layout-provider'
import { useSiteContext } from '@/context/site-provider'
import { useSiteSettings } from '@/hooks/use-api'
import { formatNumber } from '@/lib/format'
import type { SiteSettings } from '@/lib/types'
import { PageHeader } from '@/components/page-header'
import { ErrorPanel, LoadingPanel } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/**
 * Settings. Two clearly separated blocks: interface preferences (this browser, persisted in
 * cookies) and the website's own settings, read from the server and shown read-only — writing
 * them is a separate, permissioned operation that this shell does not perform.
 */
export function SettingsFeature({ siteId }: { siteId: string | null }) {
  const { lang, setLang, t } = useI18n()
  const { theme, setTheme } = useTheme()
  const { collapsible, setCollapsible } = useLayout()
  const { site } = useSiteContext()
  const settings = useSiteSettings(siteId)

  const stored = (settings.data && 'settings' in settings.data
    ? settings.data.settings
    : settings.data) as SiteSettings | undefined

  return (
    <div className='grid gap-5'>
      <PageHeader title={t('set.title')} description={t('set.subtitle')} />

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <Palette className='size-4' aria-hidden='true' />
            {t('set.appearance')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4 sm:grid-cols-3'>
          <div className='grid gap-1.5'>
            <Label>{t('set.language')}</Label>
            <Select value={lang} onValueChange={(value) => setLang(value === 'en' ? 'en' : 'ar')}>
              <SelectTrigger data-testid='settings-language'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='ar'>{t('shell.arabic')}</SelectItem>
                <SelectItem value='en'>{t('shell.english')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-1.5'>
            <Label>{t('set.theme')}</Label>
            <Select value={theme} onValueChange={(value) => setTheme(value as 'light' | 'dark' | 'system')}>
              <SelectTrigger data-testid='settings-theme'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='light'>{t('shell.light')}</SelectItem>
                <SelectItem value='dark'>{t('shell.dark')}</SelectItem>
                <SelectItem value='system'>{t('shell.system')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-1.5'>
            <Label>{t('set.layout')}</Label>
            <Select
              value={collapsible}
              onValueChange={(value) => setCollapsible(value as 'offcanvas' | 'icon' | 'none')}
            >
              <SelectTrigger data-testid='settings-layout'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='icon'>{t('set.collapsed')}</SelectItem>
                <SelectItem value='offcanvas'>{t('set.expanded')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <Monitor className='size-4' aria-hidden='true' />
            {t('set.website')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          {!siteId ? (
            <p className='text-sm text-muted-foreground'>{t('set.noSite')}</p>
          ) : settings.error ? (
            <ErrorPanel error={settings.error} onRetry={() => void settings.refetch()} />
          ) : settings.isLoading ? (
            <LoadingPanel rows={3} />
          ) : (
            <>
              <dl className='grid gap-2 text-sm'>
                <div className='flex items-center justify-between gap-3'>
                  <dt className='text-muted-foreground'>{t('common.site')}</dt>
                  <dd className='truncate'>{site?.name || '—'}</dd>
                </div>
                <div className='flex items-center justify-between gap-3'>
                  <dt className='text-muted-foreground'>{t('set.name')}</dt>
                  <dd className='truncate'>{String(stored?.name || '—')}</dd>
                </div>
                <div className='flex items-center justify-between gap-3'>
                  <dt className='text-muted-foreground'>{t('set.baseUrl')}</dt>
                  <dd className='min-w-0 truncate text-xs'>
                    <bdi dir='ltr'>{String(stored?.baseUrl || '—')}</bdi>
                  </dd>
                </div>
                <div className='flex items-center justify-between gap-3'>
                  <dt className='text-muted-foreground'>{t('set.separator')}</dt>
                  <dd className='truncate'>{String(stored?.sep || '—')}</dd>
                </div>
                <div className='flex items-center justify-between gap-3'>
                  <dt className='text-muted-foreground'>{t('set.defaults')}</dt>
                  <dd className='tabular-nums'>
                    {formatNumber(Object.keys(stored?.defaults || {}).length, lang)}
                  </dd>
                </div>
                <div className='flex items-center justify-between gap-3'>
                  <dt className='text-muted-foreground'>{t('set.templates')}</dt>
                  <dd className='tabular-nums'>
                    {formatNumber(Object.keys(stored?.templates || {}).length, lang)}
                  </dd>
                </div>
              </dl>
              <p className='text-[11px] text-muted-foreground'>{t('set.readonlyNote')}</p>
              <div className='flex gap-2'>
                <Button variant='outline' size='sm' onClick={() => void settings.refetch()}>
                  {t('common.refresh')}
                </Button>
              </div>
              <p className='font-mono text-[10px] text-muted-foreground'>
                <bdi dir='ltr'>GET /api/v1/websites/{siteId}/settings</bdi>
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
