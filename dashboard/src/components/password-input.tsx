import * as React from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

type PasswordInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type'
> & {
  ref?: React.Ref<HTMLInputElement>
}

/**
 * A password field with a reveal control.
 *
 * The field is `dir=ltr` (a password is Latin input even in the Arabic UI), so the padding that
 * keeps the text clear of the control must be *logical* — `padding-inline-end`, not `padding-right`.
 * Both numbers come from the shared tokens in `styles/theme.css`:
 *
 *   --field-control-size   the hit area (24px)
 *   --field-control-inset  its distance from the field's inline-end edge (4px)
 *   --field-control-gap    the clear space the text box keeps from it (8px)
 *   --field-gutter         the inline-end padding that reserves all three (36px)
 *
 * Measured before this change: the control sat 4px from the inline-end edge while the input only
 * reserved 12px of padding on both sides, so in RTL (control on the left, text starting on the
 * left) the eye covered the first characters — text box and control overlapped by 15px.
 *
 * The control's accessible name is localised: an Arabic page used to announce "Show password".
 */
export function PasswordInput({
  className,
  disabled,
  ref,
  ...props
}: PasswordInputProps) {
  const [showPassword, setShowPassword] = React.useState(false)
  const { t } = useI18n()
  const label = showPassword ? t('auth.hidePassword') : t('auth.showPassword')

  return (
    // The field is Latin-ordered (the caller passes dir='ltr'), so its inline-end is its right
    // edge. The wrapper states the same direction explicitly: with an RTL wrapper and an LTR
    // input, `padding-inline-end` on the input (right) and `inset-inline-end` on the control
    // (left) resolved to opposite sides, which is the overlap the owner photographed.
    <div dir='ltr' className={cn('relative rounded-md', className)}>
      <input
        type={showPassword ? 'text' : 'password'}
        className='flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50'
        style={{ paddingInlineEnd: 'var(--field-gutter)' }}
        ref={ref}
        disabled={disabled}
        {...props}
      />
      <Button
        type='button'
        size='icon'
        variant='ghost'
        disabled={disabled}
        aria-label={label}
        title={label}
        aria-pressed={showPassword}
        data-testid='password-reveal'
        className='absolute top-1/2 h-(--field-control-size) w-(--field-control-size) -translate-y-1/2 rounded-md text-muted-foreground'
        style={{ insetInlineEnd: 'var(--field-control-inset)' }}
        onClick={() => setShowPassword((prev) => !prev)}
      >
        {showPassword ? <Eye size={18} aria-hidden='true' /> : <EyeOff size={18} aria-hidden='true' />}
        <span className='sr-only'>{label}</span>
      </Button>
    </div>
  )
}
