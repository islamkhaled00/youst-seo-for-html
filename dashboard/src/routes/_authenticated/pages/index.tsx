import { createFileRoute } from '@tanstack/react-router'
import { PagesFeature } from '@/features/pages'
import { useSiteContext } from '@/context/site-provider'
import { siteSearchSchema, useSyncSiteFromSearch } from '@/hooks/use-sync-site'

export const Route = createFileRoute('/_authenticated/pages/')({
  validateSearch: (search) => siteSearchSchema.parse(search),
  component: RouteComponent,
})

function RouteComponent() {
  const { site } = Route.useSearch()
  useSyncSiteFromSearch(site)
  const { siteId } = useSiteContext()
  return <PagesFeature siteId={site || siteId} />
}
