import type { Lang } from '@/i18n/messages'

/**
 * Dates are Gregorian and digits are Latin in both languages — the brief asks for Gregorian
 * dates in the Arabic interface, and mixing Arabic-Indic digits with Latin identifiers in the
 * same table is unreadable. `calendar: 'gregory'` is explicit, never the platform default.
 */
function localeFor(lang: Lang, withTime = false): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', {
    calendar: 'gregory',
    numberingSystem: 'latn',
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' as const } : {}),
  })
}

export function formatDate(value: string | null | undefined, lang: Lang): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return localeFor(lang).format(date)
}

export function formatDateTime(value: string | null | undefined, lang: Lang): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return localeFor(lang, true).format(date)
}

export function formatNumber(value: number | null | undefined, lang: Lang): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', {
    numberingSystem: 'latn',
    maximumFractionDigits: 1,
  }).format(value)
}

export function formatDuration(seconds: number | null | undefined, lang: Lang): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—'
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (lang === 'ar') {
    if (hours > 0) return hours + ' س ' + minutes + ' د'
    if (minutes > 0) return minutes + ' د ' + (total % 60) + ' ث'
    return total + ' ث'
  }
  if (hours > 0) return hours + 'h ' + minutes + 'm'
  if (minutes > 0) return minutes + 'm ' + (total % 60) + 's'
  return total + 's'
}
