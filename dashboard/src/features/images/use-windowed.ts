/**
 * Windowed rendering for the Image Studio's library.
 *
 * The library can hold thousands of occurrences (one image used on twenty pages is twenty rows),
 * and a screen that mounts them all is unusable before it is slow. This keeps the DOM to
 * `viewportRows + overscan` rows and reports the offset a spacer needs — the standard fixed-height
 * window, without pulling a virtualiser dependency into the product's bundle.
 *
 * It is a *rendering* optimisation only: the rows are whatever the server returned, and the count
 * reported on screen is the server's row count, never the mounted-node count.
 */
import { useEffect, useState, type RefObject } from 'react'

/** The scroll container's own geometry, measured (never guessed from a media query).
 *  Values only: the caller owns the ref, so nothing here is a ref-like object read during render. */
export type ScrollMeasure = {
  width: number
  height: number
  scrollTop: number
}

export function useScrollMeasure(ref: RefObject<HTMLDivElement | null>): ScrollMeasure {
  const [width, setWidth] = useState(0)
  const [height, setHeight] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const onScroll = () => setScrollTop(node.scrollTop)
    const measure = () => {
      setWidth(node.clientWidth || 0)
      setHeight(node.clientHeight || 0)
    }
    node.addEventListener('scroll', onScroll, { passive: true })
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(node)
    return () => {
      node.removeEventListener('scroll', onScroll)
      observer?.disconnect()
    }
  }, [ref])

  return { width, height, scrollTop }
}

export type Range = { start: number; end: number; offsetY: number; totalHeight: number }

/**
 * The visible row window for a fixed row height. Pure, so the grid and the list can compute it
 * from their own geometry and the caller can render a spacer from `offsetY` / `totalHeight`.
 */
export function windowRange({
  rowCount,
  rowHeight,
  scrollTop,
  viewportHeight,
  overscan = 2,
}: {
  rowCount: number
  rowHeight: number
  scrollTop: number
  viewportHeight: number
  overscan?: number
}): Range {
  const height = Math.max(1, rowHeight)
  if (rowCount <= 0) return { start: 0, end: 0, offsetY: 0, totalHeight: 0 }
  const visible = Math.max(1, Math.ceil(Math.max(viewportHeight, 1) / height)) + overscan * 2
  const first = Math.max(0, Math.floor(Math.max(scrollTop, 0) / height) - overscan)
  return {
    start: first,
    end: Math.min(rowCount, first + visible),
    offsetY: first * height,
    totalHeight: rowCount * height,
  }
}

/** How many cards fit at a measured width; the card keeps a readable floor of ~232px. */
export function columnsFor(width: number): number {
  if (!width) return 1
  if (width >= 1360) return 4
  if (width >= 1000) return 3
  if (width >= 640) return 2
  return 1
}
