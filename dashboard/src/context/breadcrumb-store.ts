/**
 * Breadcrumb tail store.
 *
 * The header breadcrumb is "section" from the path plus whatever the current screen knows about
 * what it is showing (a page title, a website name). A screen registers that tail in an effect, so
 * the value lives in a tiny external store keyed by pathname rather than in provider state — a
 * navigation to another path simply stops matching, and the header never guesses an id.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useRouterState } from '@tanstack/react-router'
import type { Crumb } from '@/components/breadcrumbs'

type Snapshot = { path: string; crumbs: Crumb[] }

const EMPTY: Crumb[] = []
let snapshot: Snapshot = { path: '', crumbs: EMPTY }
const listeners = new Set<() => void>()

function sameCrumbs(a: Crumb[], b: Crumb[]) {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((crumb, i) => crumb.label === b[i].label && crumb.to === b[i].to)
}

export function setBreadcrumbTail(path: string, crumbs: Crumb[]) {
  if (snapshot.path === path && sameCrumbs(snapshot.crumbs, crumbs)) return
  snapshot = { path, crumbs }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return snapshot
}

/** The tail that belongs to the current path (empty when another screen registered it). */
export function useBreadcrumbTail(): Crumb[] {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return current.path === pathname ? current.crumbs : EMPTY
}

/** Register the current screen's trailing crumb(s). */
export function useSetBreadcrumbTail(crumbs: Crumb[], deps: unknown[] = []) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  useEffect(() => {
    setBreadcrumbTail(pathname, crumbs)
    // the caller decides what identifies its crumb; the array is rebuilt every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, ...deps])
}
