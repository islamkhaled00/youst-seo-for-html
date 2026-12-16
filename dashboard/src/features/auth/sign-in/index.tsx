import { useSearch } from '@tanstack/react-router'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useI18n } from '@/i18n'
import { AuthLayout } from '../auth-layout'
import { UserAuthForm } from './components/user-auth-form'

export function SignIn() {
  const { redirect } = useSearch({ from: '/(auth)/sign-in' })
  const { t } = useI18n()

  return (
    <AuthLayout>
      <Card className='gap-3'>
        <CardHeader className='gap-1'>
          <CardTitle className='text-lg tracking-tight'>{t('auth.signInTo')}</CardTitle>
          <CardDescription>{t('auth.realEndpoint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <UserAuthForm redirectTo={redirect} />
        </CardContent>
      </Card>
    </AuthLayout>
  )
}
