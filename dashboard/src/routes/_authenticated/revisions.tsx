import { createFileRoute } from '@tanstack/react-router'
import { RevisionsFeature } from '@/features/revisions'
import { useSiteContext } from '@/context/site-provider'
import { siteSearchSchema, useSyncSiteFromSearch } from '@/hooks/use-sync-site'

export const Route = createFileRoute('/_authenticated/revisions')({
  validateSearch: (search) => siteSearchSchema.parse(search),
  component: RouteComponent,
})

function RouteComponent() {
  const { site, page } = Route.useSearch()
  useSyncSiteFromSearch(site)
  const { siteId } = useSiteContext()
  return <RevisionsFeature siteId={site || siteId} pageId={page || null} />
}
