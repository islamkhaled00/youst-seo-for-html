import { useI18n } from '@/i18n'

/** The administration footer, verbatim as approved by the owner. */
export function AppFooter() {
  const { t } = useI18n()
  return (
    <footer className='mt-auto flex flex-col items-center justify-between gap-1 border-t px-4 py-3 text-[11px] text-muted-foreground sm:flex-row'>
      <span>{t('app.footer')}</span>
      <span className='text-brand-teal'>{t('app.tagline')}</span>
    </footer>
  )
}
