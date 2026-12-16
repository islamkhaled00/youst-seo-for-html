/**
 * The approved logo lockup, unmodified in content.
 *
 * `rankmadar-logo.png` is the locked master (SHA-256 306b6711…2832, dark background, raster, not
 * transparent, not vector). The UI displays `rankmadar-logo-720.png`, a pure downscale of the same
 * artwork (no crop, no stretch, no recolour) so a page does not carry 1.6 MB. The PNG already
 * contains the wordmark AND the founder line, so nothing is drawn beside it in the lockup variant.
 * When there is no room for the full lockup the caller uses <BrandLabel /> instead of shrinking it.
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
