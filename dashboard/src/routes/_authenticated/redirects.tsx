import { createFileRoute } from '@tanstack/react-router'
import { RedirectsFeature } from '@/features/redirects'
import { useSiteContext } from '@/context/site-provider'
import { siteSearchSchema, useSyncSiteFromSearch } from '@/hooks/use-sync-site'

export const Route = createFileRoute('/_authenticated/redirects')({
  validateSearch: (search) => siteSearchSchema.parse(search),
  component: RouteComponent,
})

function RouteComponent() {
  const { site } = Route.useSearch()
  useSyncSiteFromSearch(site)
  const { siteId } = useSiteContext()
  return <RedirectsFeature siteId={site || siteId} />
}
