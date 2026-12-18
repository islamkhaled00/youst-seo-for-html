import { createFileRoute } from '@tanstack/react-router'
import { StudioFeature } from '@/features/studio'

/**
 * `/studio/$siteId/$pageId` — the Content Studio inside the authenticated shell.
 *
 * The website comes from the path, not from a search param: a studio link is a link to one page of
 * one website, and it must not silently open a different site's record when the cookie says so.
 */
export const Route = createFileRoute('/_authenticated/studio/$siteId/$pageId')({
  component: RouteComponent,
})

function RouteComponent() {
  const { siteId, pageId } = Route.useParams()
  return <StudioFeature siteId={siteId} pageId={pageId} />
}
