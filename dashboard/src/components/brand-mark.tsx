import * as React from 'react'
import { useI18n } from '@/i18n'

/**
 * The approved logo lockup, unmodified in content.
 *
 * `rankmadar-logo.png` is the locked master (SHA-256 306b6711…2832, dark background, raster, not
 * transparent, not vector). The UI displays `rankmadar-logo-720.png`, a pure downscale of the same
 * artwork (no crop, no stretch, no recolour) so a page does not carry 1.6 MB. The PNG already
 * contains the wordmark AND the founder line, so nothing is drawn beside it in the lockup variant.
 * When there is no room for the full lockup the caller uses <BrandLabel /> instead of shrinking it.
 *
 * `rankmadar-emblem-96.png` is the compact mark: a 600×600 crop of the master that contains the
 * whole galaxy/radar emblem (measured bright-content bbox inside the crop is left 87 px, right
 * 572 px, with the top and bottom inside the frame, and no wordmark pixels — the wordmark starts
 * at x=610 in the master), then one Lanczos downscale of that crop. A 64 px glyph of the full
 * 1672×941 lockup is illegible, so this dimension crop is used only where the wordmark is present
 * as text beside it (<BrandLabel />), never on its own as the product signature.
 *
 * Every variant carries an `onError` state: a mark that cannot be fetched renders the approved
 * attribution as text plus a labelled notice. Before this, a missing file left a broken-image glyph
 * and no name at all, and nothing in the page said the mark was missing.
 */

const LOCKUP_SRC = '/admin/app/brand/rankmadar-logo-720.png'
const EMBLEM_SRC = '/admin/app/brand/rankmadar-emblem-96.png'

/** The artwork's own aspect ratio: 1672×941 master, 720×405 downscale — both ≈ 1.7768. */
const LOCKUP_ASPECT = 405 / 720

export function BrandLockup({
  className = '',
  width = 320,
  plate = true,
}: {
  className?: string
  width?: number
  plate?: boolean
}) {
  const { t } = useI18n()
  const [failed, setFailed] = React.useState(false)
  const height = Math.round(width * LOCKUP_ASPECT)

  if (failed) {
    return (
      <div
        className={'grid gap-1 ' + className}
        style={{ width, minHeight: height }}
        data-testid='brand-lockup-missing'
      >
        <span className='text-sm font-semibold text-brand-starlight'>{t('app.name')}</span>
        <span className='text-xs text-brand-starlight/80'>{t('brand.attribution')}</span>
        <span className='text-[11px] text-brand-starlight/60'>{t('auth.brandMissing')}</span>
      </div>
    )
  }

  return (
    <img
      src={LOCKUP_SRC}
      alt={t('brand.attribution')}
      width={width}
      height={height}
      className={'block max-w-full rounded-lg ' + className}
      // the artwork is a dark-surface image: keep it on its own dark plate, never over a form
      style={plate ? { background: 'var(--brand-midnight)' } : undefined}
      decoding='async'
      data-testid='brand-lockup'
      onError={() => setFailed(true)}
    />
  )
}

/**
 * The compact mark for a header slot: the emblem from the master, cropped whole (no ring, tick or
 * star cut), downscaled once. `decorative` keeps it out of the accessibility tree when the text
 * beside it already names the product; when it is the only mark (a phone header) the caller passes
 * `decorative={false}` so the approved attribution is still announced.
 */
export function BrandEmblem({
  size = 32,
  className = '',
  decorative = true,
}: {
  size?: number
  className?: string
  decorative?: boolean
}) {
  const { t } = useI18n()
  const [failed, setFailed] = React.useState(false)
  if (failed) {
    return (
      <span
        className={'grid shrink-0 place-items-center rounded-md bg-brand-midnight text-[10px] font-semibold text-brand-teal ' + className}
        style={{ width: size, height: size }}
        aria-label={t('brand.attribution')}
        data-testid='brand-emblem-missing'
      >
        R
      </span>
    )
  }
  return (
    <img
      src={EMBLEM_SRC}
      alt={decorative ? '' : t('brand.attribution')}
      aria-hidden={decorative ? 'true' : undefined}
      width={size}
      height={size}
      className={'shrink-0 rounded-md ' + className}
      decoding='async'
      data-testid='brand-emblem'
      onError={() => setFailed(true)}
    />
  )
}

/** Compact brand label for headers and the sidebar: text only, no squeezed artwork. */
export function BrandLabel({
  subtitle,
  className = '',
}: {
  subtitle?: string
  className?: string
}) {
  return (
    <div className={'grid leading-tight ' + className}>
      <span className='truncate text-sm font-semibold tracking-tight'>RankMadar</span>
      <span className='truncate text-xs font-medium text-brand-teal'>رانك مدار</span>
      {subtitle ? (
        <span className='truncate text-[11px] text-sidebar-foreground/60'>{subtitle}</span>
      ) : null}
    </div>
  )
}
