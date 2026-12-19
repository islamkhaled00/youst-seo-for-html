/**
 * Absolute page URLs for the shared-file lists.
 *
 * The server names the pages that share a file as `pageUrl` values taken from the audit rows, and
 * those are sometimes paths (`/products/`) and sometimes absolute (`https://site/products/`) — the
 * row shape carries both. A list that says "/products/" does not tell a reader which site it is on,
 * so every page in a write-confirmation list is resolved against the audit's own `baseUrl` first.
 * A value that is already absolute is left exactly as the server sent it.
 */
export function absolutePageUrl(pageUrl: string, baseUrl: string | null | undefined): string {
  if (/^https?:\/\//i.test(pageUrl)) return pageUrl
  if (!baseUrl) return pageUrl
  try {
    return new URL(pageUrl, baseUrl).toString()
  } catch {
    return pageUrl
  }
}
