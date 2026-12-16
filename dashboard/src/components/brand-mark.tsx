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
 */
export function BrandLockup({
  className = '',
  width = 320,
}: {
  className?: string
  width?: number
}) {
  return (
    <img
      src='/admin/app/brand/rankmadar-logo-720.png'
      alt='RankMadar — by Eng. Islam Khaled'
      width={width}
      height={Math.round((width * 941) / 1672)}
      className={'rounded-lg ' + className}
      // the artwork is a dark-surface image: keep it on its own dark plate, never over a form
      style={{ background: 'var(--brand-midnight)' }}
      decoding='async'
    />
  )
}

/**
 * The compact mark for a 32 px slot: the emblem from the master, cropped whole (no ring, tick or
 * star cut), downscaled once. `decorative` keeps it out of the accessibility tree when the text
 * beside it already names the product.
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
  return (
    <img
      src='/admin/app/brand/rankmadar-emblem-96.png'
      alt={decorative ? '' : 'RankMadar emblem'}
      aria-hidden={decorative ? 'true' : undefined}
      width={size}
      height={size}
      className={'shrink-0 rounded-md ' + className}
      decoding='async'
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
