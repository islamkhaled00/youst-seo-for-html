import { useI18n } from '@/i18n'
import { BrandLockup } from '@/components/brand-mark'
import { LangSwitch } from '@/components/lang-switch'
import { ThemeSwitch } from '@/components/theme-switch'

/**
 * Sign-in surface.
 *
 * One column: the approved lockup, then its attribution line, then the form — the mark and the
 * fields read as one object instead of being pulled to opposite corners of a two-panel layout.
 *
 * The lockup is a dark-background raster, so it is never placed on a light card and never "made
 * transparent": it keeps the midnight plate it was approved on. `BrandLockup` renders the approved
 * name and the attribution as text when the file cannot be fetched, so a sign-in attempt without
 * the image still names the product.
 *
 * Helper copy appears exactly once on this page. It used to appear three times: in the panel
 * description, in the card description and again under the submit button — the same sentence, in
 * the same viewport. The one that stays is the form's own line (`auth.realEndpoint`).
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  return (
    <div className='flex min-h-svh flex-col bg-background'>
      <div className='flex items-center justify-end gap-1 p-3'>
        <LangSwitch />
        <ThemeSwitch />
      </div>

      <div className='flex flex-1 items-start justify-center px-4 pb-8 sm:items-center'>
        <div className='grid w-full max-w-sm gap-5'>
          <div className='grid gap-2'>
            <BrandLockup width={320} className='w-full' />
            <p className='text-xs font-medium text-muted-foreground' data-testid='brand-attribution'>
              {t('brand.attribution')}
            </p>
          </div>

          {children}

          <p className='text-center text-[11px] leading-relaxed text-muted-foreground'>
            {t('app.footer')}
          </p>
        </div>
      </div>
    </div>
  )
}
