/**
 * Locale provider: Arabic and English, persisted in a cookie, mirrored into the document.
 *
 * Direction is not inferred twice: this provider sets the product's language and asks the
 * existing `DirectionProvider` for the matching direction, so Radix portals, the sidebar and
 * every logical CSS property follow one source.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { setCookie } from '@/lib/cookies'
import { useDirection } from '@/context/direction-provider'
import { messages, type Lang, type MessageKey } from './messages'

const LANG_COOKIE_NAME = 'lang'
const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 // 1 year

export type TranslateVars = Record<string, string | number>

export type I18nContextValue = {
  lang: Lang
  dir: 'ltr' | 'rtl'
  setLang: (lang: Lang) => void
  toggleLang: () => void
  t: (key: MessageKey, vars?: TranslateVars) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const { dir, setDir } = useDirection()

  const [lang, _setLang] = useState<Lang>(() => {
    const cookie = readLangCookie()
    if (cookie) return cookie
    const htmlLang = typeof document === 'undefined' ? '' : document.documentElement.lang
    return htmlLang === 'en' ? 'en' : 'ar'
  })

  useEffect(() => {
    document.documentElement.lang = lang
    const wanted = lang === 'ar' ? 'rtl' : 'ltr'
    if (dir !== wanted) setDir(wanted)
    // setDir is stable enough for this effect; it only compares the two values
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, dir])

  const setLang = useCallback((next: Lang) => {
    setCookie(LANG_COOKIE_NAME, next, LANG_COOKIE_MAX_AGE)
    _setLang(next)
  }, [])

  const t = useCallback(
    (key: MessageKey, vars?: TranslateVars) => {
      const dict = messages[lang] as Record<string, string>
      const raw = dict[key] ?? key
      if (!vars) return raw
      return Object.entries(vars).reduce(
        (out, [name, value]) => out.split('{' + name + '}').join(String(value)),
        raw
      )
    },
    [lang]
  )

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      setLang,
      toggleLang: () => setLang(lang === 'ar' ? 'en' : 'ar'),
      t,
    }),
    [lang, setLang, t]
  )

  return <I18nContext value={value}>{children}</I18nContext>
}

function readLangCookie(): Lang | null {
  if (typeof document === 'undefined') return null
  const match = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith(LANG_COOKIE_NAME + '='))
  if (!match) return null
  const value = match.slice(LANG_COOKIE_NAME.length + 1)
  return value === 'ar' || value === 'en' ? value : null
}

// eslint-disable-next-line react-refresh/only-export-components
export function useI18n() {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used within a LocaleProvider')
  return ctx
}
