import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Initials for an avatar fallback: first letter of the first two words. */
export function initials(displayName: string): string {
  const parts = String(displayName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/**
 * The path part of a stored URL, for a compact table cell. A value that is not an absolute URL
 * (an identifier, a relative path) is returned unchanged — never "repaired" into a fake URL.
 */
export function pathOf(url: string | null | undefined): string {
  const value = String(url || '')
  if (!value) return ''
  try {
    const parsed = new URL(value)
    return parsed.pathname + parsed.search
  } catch {
    return value
  }
}
