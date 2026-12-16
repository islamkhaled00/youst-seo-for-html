import { createFileRoute } from '@tanstack/react-router'
import { PageDetailFeature } from '@/features/pages/detail'
import { useSiteContext } from '@/context/site-provider'
import { siteSearchSchema, useSyncSiteFromSearch } from '@/hooks/use-sync-site'

export const Route = createFileRoute('/_authenticated/pages/$pageId')({
  validateSearch: (search) => siteSearchSchema.parse(search),
  component: RouteComponent,
})

function RouteComponent() {
  const { pageId } = Route.useParams()
  const { site } = Route.useSearch()
  useSyncSiteFromSearch(site)
  const { siteId } = useSiteContext()
  return <PageDetailFeature siteId={site || siteId} pageId={pageId} />
}
