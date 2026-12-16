import { useI18n } from '@/i18n'
import { BrandLockup } from '@/components/brand-mark'
import { LangSwitch } from '@/components/lang-switch'
import { ThemeSwitch } from '@/components/theme-switch'

/**
 * Sign-in surface.
 *
 * The brand panel is a midnight surface because the approved artwork is a dark-background raster
 * — it is never placed on a light card and never "made transparent". No founder line is repeated
 * beside the lockup: the lockup already carries `by Eng. Islam Khaled`, and the same attribution
 * is in the footer of the page.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  const { lang, t } = useI18n()
  return (
    <div className='flex min-h-svh flex-col bg-background'>
      <div className='flex flex-1 flex-col lg:grid lg:grid-cols-2'>
        <aside className='relative flex flex-col justify-between gap-6 bg-brand-midnight p-6 text-brand-starlight lg:p-10'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-xs font-medium tracking-wide text-brand-teal'>
              {t('app.engine')}
            </span>
            <span className='rounded-full border border-white/15 px-2 py-0.5 text-[10px] text-brand-starlight/70'>
              v0.1.0
            </span>
          </div>
          <div className='flex flex-col items-start gap-4'>
            <BrandLockup width={lang === 'ar' ? 360 : 360} className='max-w-full' />
            <div className='grid gap-1'>
              <p className='text-sm text-brand-starlight/80'>{t('app.descriptor')}</p>
              <p className='text-sm text-brand-starlight/80' dir='rtl'>
                {t('app.descriptorAr')}
              </p>
            </div>
            <p className='text-xs font-medium text-brand-teal'>{t('app.tagline')}</p>
          </div>
          <p className='text-[11px] leading-relaxed text-brand-starlight/50'>
            {t('auth.realEndpoint')}
          </p>
        </aside>

        <section className='flex flex-1 flex-col'>
          <div className='flex items-center justify-end gap-1 p-3'>
            <LangSwitch />
            <ThemeSwitch />
          </div>
          <div className='flex flex-1 items-center justify-center px-4 pb-7'>
            <div className='w-full max-w-sm'>{children}</div>
          </div>
          <footer className='border-t px-4 py-3 text-center text-[11px] text-muted-foreground'>
            {t('app.footer')}
          </footer>
        </section>
      </div>
    </div>
  )
}
