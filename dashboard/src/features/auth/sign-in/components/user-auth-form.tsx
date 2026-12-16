import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, LogIn } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { useI18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth-store'
import type { ApiFailure } from '@/lib/api'
import type { MessageKey } from '@/i18n/messages'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/password-input'
import { Alert, AlertDescription } from '@/components/ui/alert'

const SPA_BASE = '/admin/app'

function failureMessageKey(failure: ApiFailure): MessageKey {
  if (failure.network) return 'auth.networkError'
  if (failure.code === 'EBADCREDENTIALS' || failure.status === 401) return 'auth.badCredentials'
  if (failure.code === 'RATE_LIMITED' || failure.status === 429) return 'auth.rateLimited'
  if (failure.status === 403) return 'auth.forbidden'
  return 'auth.serverError'
}

/**
 * Real sign-in. This posts to the product's own endpoint and the server answers 401 with
 * EBADCREDENTIALS, 403 for a disallowed account, or sets the HttpOnly `yse_sid` cookie.
 * There is no sleep(), no mock user and no client-side token — nothing here can look like a
 * working login when the server refused it.
 */
export function UserAuthForm({ redirectTo }: { redirectTo?: string }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const login = useAuthStore((s) => s.login)
  const [failure, setFailure] = useState<ApiFailure | null>(null)

  const schema = z.object({
    email: z.string().min(1, t('auth.enterEmail')),
    password: z.string().min(1, t('auth.enterPassword')),
  })

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  })

  async function onSubmit(values: z.infer<typeof schema>) {
    setFailure(null)
    try {
      await login(values.email, values.password)
      const target = safeInternalPath(redirectTo)
      await navigate({ to: target, replace: true })
    } catch (error) {
      setFailure(error as ApiFailure)
    }
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className='grid gap-4'
        noValidate
        data-testid='sign-in-form'
      >
        {failure ? (
          <Alert variant='destructive' data-testid='sign-in-error'>
            <AlertDescription>
              {t(failureMessageKey(failure))}
              <span className='mt-1 block text-xs opacity-80'>
                {failure.status ? `HTTP ${failure.status} · ` : ''}
                {failure.code}
                {failure.requestId ? ' · ' + failure.requestId : ''}
              </span>
            </AlertDescription>
          </Alert>
        ) : null}

        <FormField
          control={form.control}
          name='email'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('auth.email')}</FormLabel>
              <FormControl>
                <Input
                  type='email'
                  autoComplete='username'
                  dir='ltr'
                  placeholder='name@example.com'
                  data-testid='sign-in-email'
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name='password'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('auth.password')}</FormLabel>
              <FormControl>
                <PasswordInput
                  autoComplete='current-password'
                  dir='ltr'
                  placeholder='********'
                  data-testid='sign-in-password'
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button className='mt-1' disabled={form.formState.isSubmitting} data-testid='sign-in-submit'>
          {form.formState.isSubmitting ? (
            <Loader2 className='animate-spin' />
          ) : (
            <LogIn className='rtl:rotate-180' />
          )}
          {form.formState.isSubmitting ? t('auth.submitting') : t('auth.submit')}
        </Button>
        <p className='text-center text-[11px] leading-relaxed text-muted-foreground'>
          {t('auth.realEndpoint')}
        </p>
      </form>
    </Form>
  )
}

/** Only a path inside this SPA is a valid post-login destination. */
function safeInternalPath(redirect: string | undefined): string {
  if (!redirect) return '/'
  const path = redirect.startsWith(SPA_BASE) ? redirect.slice(SPA_BASE.length) || '/' : redirect
  if (!path.startsWith('/') || path.startsWith('//')) return '/'
  if (path.startsWith('/sign-in')) return '/'
  return path
}
