/**
 * Page search palette (⌘K / Ctrl-K).
 *
 * The list is the website's real page list (`GET /api/v1/websites/:id/pages`), filtered in the
 * browser because the endpoint takes no text query. No result is ever synthesised: if the
 * request failed the palette says so and offers a retry.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

type PageSearchContextValue = {
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
}

const PageSearchContext = createContext<PageSearchContextValue | null>(null)

export function PageSearchProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false)

  const toggle = useCallback(() => setOpen((o) => !o), [])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [])

  return <PageSearchContext value={{ open, setOpen, toggle }}>{children}</PageSearchContext>
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePageSearch() {
  const ctx = useContext(PageSearchContext)
  if (!ctx) throw new Error('usePageSearch must be used within a PageSearchProvider')
  return ctx
}
