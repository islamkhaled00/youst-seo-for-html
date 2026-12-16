import { useNavigate, useRouter } from '@tanstack/react-router'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'

export function ForbiddenError() {
  const navigate = useNavigate()
  const { history } = useRouter()
  const { t } = useI18n()
  return (
    <div className='h-svh'>
      <div className='m-auto flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center'>
        <h1 className='text-[6rem] leading-tight font-bold'>403</h1>
        <span className='font-medium'>{t('auth.forbidden')}</span>
        <p className='text-muted-foreground'>{t('shell.error')}</p>
        <div className='mt-6 flex gap-3'>
          <Button variant='outline' onClick={() => history.go(-1)}>
            {t('shell.back')}
          </Button>
          <Button onClick={() => void navigate({ to: '/' })}>{t('nav.dashboard')}</Button>
        </div>
      </div>
    </div>
  )
}
