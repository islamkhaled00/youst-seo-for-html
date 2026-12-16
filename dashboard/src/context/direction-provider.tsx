import { createContext, useContext, useEffect, useState } from 'react'
import { DirectionProvider as RdxDirProvider } from '@radix-ui/react-direction'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'

/**
 * Upstream shadcn-admin direction contract (Radix direction + document dir + cookie).
 *
 * One deliberate change for this product: when no `dir` cookie exists the default direction is
 * derived from the persisted interface language, so a first visit in Arabic is RTL immediately
 * instead of flipping after the locale provider mounts.
 */
export type Direction = 'ltr' | 'rtl'

const DIRECTION_COOKIE_NAME = 'dir'
const DIRECTION_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 // 1 year

function initialDirection(): Direction {
  const saved = getCookie(DIRECTION_COOKIE_NAME)
  if (saved === 'ltr' || saved === 'rtl') return saved
  const lang = getCookie('lang')
  if (lang === 'en') return 'ltr'
  // the Arabic-first default for this product; index.html also ships lang="ar" dir="rtl"
  return 'rtl'
}

type DirectionContextType = {
  defaultDir: Direction
  dir: Direction
  setDir: (dir: Direction) => void
  resetDir: () => void
}

const DirectionContext = createContext<DirectionContextType | null>(null)

export function DirectionProvider({ children }: { children: React.ReactNode }) {
  const [dir, _setDir] = useState<Direction>(initialDirection)

  useEffect(() => {
    document.documentElement.setAttribute('dir', dir)
  }, [dir])

  const setDir = (next: Direction) => {
    _setDir(next)
    setCookie(DIRECTION_COOKIE_NAME, next, DIRECTION_COOKIE_MAX_AGE)
  }

  const resetDir = () => {
    removeCookie(DIRECTION_COOKIE_NAME)
    _setDir(initialDirection())
  }

  return (
    <DirectionContext
      value={{
        defaultDir: 'rtl',
        dir,
        setDir,
        resetDir,
      }}
    >
      <RdxDirProvider dir={dir}>{children}</RdxDirProvider>
    </DirectionContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useDirection() {
  const context = useContext(DirectionContext)
  if (!context) {
    throw new Error('useDirection must be used within a DirectionProvider')
  }
  return context
}
