import { useNavigate, useLocation } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/i18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/**
 * Sign out calls the real endpoint (POST /api/v1/auth/login's sibling `auth/logout`), which
 * revokes the session server-side. The dialog never claims success it cannot see.
 */
export function SignOutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const location = useLocation()
  const logout = useAuthStore((s) => s.logout)
  const { t } = useI18n()

  const handleSignOut = async () => {
    await logout()
    navigate({ to: '/sign-in', search: { redirect: location.href }, replace: true })
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('auth.signOutConfirm')}</AlertDialogTitle>
          <AlertDialogDescription>{t('auth.signOutBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('auth.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => void handleSignOut()} data-testid='confirm-sign-out'>
            {t('auth.signOut')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
