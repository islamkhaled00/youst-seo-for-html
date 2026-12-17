/**
 * Shared presentation helpers for the Image SEO screen — kept out of the component files so the
 * UI module exports components only (and so all three files read a byte the same way).
 */
import type { Lang } from '@/i18n/messages'
import { formatNumber } from '@/lib/format'
import type { AssessmentState } from './api'
import type { ImageKey } from './messages'

/** Real bytes, formatted for a human: `922 KB`, `2.4 MB`. `null` is an em dash, never a zero. */
export function formatBytes(value: number | null | undefined, lang: Lang): string {
  if (value == null) return '—'
  if (value < 1024) return formatNumber(value, lang) + ' B'
  if (value < 1024 * 1024) return formatNumber(Math.round(value / 1024), lang) + ' KB'
  return (value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 2 : 1) + ' MB'
}

export const TONE: Record<AssessmentState, string> = {
  problem: 'text-status-bad',
  unknown: 'text-muted-foreground',
  ok: 'text-status-good',
  'not-applicable': 'text-muted-foreground',
}

export const BADGE_VARIANT: Record<AssessmentState, 'outline' | 'secondary' | 'destructive'> = {
  problem: 'destructive',
  unknown: 'outline',
  ok: 'secondary',
  'not-applicable': 'outline',
}

/** A check's short label. A missing key falls back to the id, which is what the server sent. */
export function checkLabel(tt: (key: ImageKey) => string, id: string): string {
  const key = ('img.check.' + id) as ImageKey
  const text = tt(key)
  return text === key ? id : text
}

export function percentText(value: number | null | undefined, lang: Lang): string {
  if (value == null) return '—'
  return formatNumber(value, lang) + '%'
}
