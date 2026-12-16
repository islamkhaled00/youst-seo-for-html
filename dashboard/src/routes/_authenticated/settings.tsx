import { createFileRoute } from '@tanstack/react-router'
import { SettingsFeature } from '@/features/settings'
import { useSiteContext } from '@/context/site-provider'
import { siteSearchSchema, useSyncSiteFromSearch } from '@/hooks/use-sync-site'

export const Route = createFileRoute('/_authenticated/settings')({
  validateSearch: (search) => siteSearchSchema.parse(search),
  component: RouteComponent,
})

function RouteComponent() {
  const { site } = Route.useSearch()
  useSyncSiteFromSearch(site)
  const { siteId } = useSiteContext()
  return <SettingsFeature siteId={site || siteId} />
}
