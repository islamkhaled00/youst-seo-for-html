/**
 * The bytes of one image, exactly as the server serves them — and their SHA-256.
 *
 * The optimiser reports the hashes it computed (`plan.sha256.before/after`, `restored.sha256`), but
 * a number a server reports about itself is still the server's word. This module fetches the file
 * from `GET /api/v1/images/file` (the same endpoint the `<img>` uses, no `w` parameter, so no
 * thumbnail re-encoding) and hashes the bytes in the browser. That is what makes "the restore put
 * the original bytes back" checkable in the UI instead of credible.
 *
 * `crypto.subtle` is available because the dashboard is served from a secure context
 * (`https://` in production, `http://127.0.0.1` locally, which browsers treat as trustworthy).
 */
import { api } from '@/lib/api'

export type ServedBytes = {
  bytes: number
  sha256: string
  type: string
  /** a short human tag: `sha256:ab12…` — never used for comparison */
  short: string
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Fetch the file's real bytes through the dashboard's own client (session cookie included). */
export async function readServedBytes(siteId: string, src: string): Promise<ServedBytes> {
  const params = new URLSearchParams({ websiteId: siteId, src })
  const response = await api.get('/v1/images/file?' + params.toString(), { responseType: 'arraybuffer', timeout: 20000 })
  const buffer = response.data as ArrayBuffer
  const sha256 = await sha256Hex(buffer)
  return {
    bytes: buffer.byteLength,
    sha256,
    type: String(response.headers['content-type'] || ''),
    short: 'sha256:' + sha256.slice(0, 12) + '…',
  }
}
