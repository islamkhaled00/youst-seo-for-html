import { createFileRoute } from '@tanstack/react-router'
import { WebsiteDetailFeature } from '@/features/websites/detail'

export const Route = createFileRoute('/_authenticated/websites/$siteId')({
  component: RouteComponent,
})

function RouteComponent() {
  const { siteId } = Route.useParams()
  return <WebsiteDetailFeature siteId={siteId} />
}
