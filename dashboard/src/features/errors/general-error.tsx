import { useNavigate, useRouter } from '@tanstack/react-router'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'

export function GeneralError({
  className,
  minimal = false,
}: React.HTMLAttributes<HTMLDivElement> & { minimal?: boolean }) {
  const navigate = useNavigate()
  const { history } = useRouter()
  const { t } = useI18n()
  return (
    <div className={cn('h-svh w-full', className)}>
      <div className='m-auto flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center'>
        {!minimal && <h1 className='text-[6rem] leading-tight font-bold'>500</h1>}
        <span className='font-medium'>{t('shell.error')}</span>
        <p className='text-muted-foreground'>{t('auth.serverError')}</p>
        {!minimal && (
          <div className='mt-6 flex gap-3'>
            <Button variant='outline' onClick={() => history.go(-1)}>
              {t('shell.back')}
            </Button>
            <Button onClick={() => void navigate({ to: '/' })}>{t('nav.dashboard')}</Button>
          </div>
        )}
      </div>
    </div>
  )
}
