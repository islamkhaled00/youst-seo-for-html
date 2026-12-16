import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Check, Languages } from 'lucide-react'
import { cn } from '@/lib/utils'

export function LangSwitch() {
  const { lang, setLang, t } = useI18n()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant='ghost'
          size='icon'
          className='scale-95 rounded-full'
          aria-label={t('shell.language')}
          data-testid='lang-switch'
        >
          <Languages className='size-[1.2rem]' />
          <span className='sr-only'>{t('shell.language')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        <DropdownMenuLabel>{t('shell.language')}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setLang('ar')} data-testid='lang-ar'>
          {t('shell.arabic')}
          <Check size={14} className={cn('ms-auto', lang !== 'ar' && 'hidden')} />
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setLang('en')} data-testid='lang-en'>
          {t('shell.english')}
          <Check size={14} className={cn('ms-auto', lang !== 'en' && 'hidden')} />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
