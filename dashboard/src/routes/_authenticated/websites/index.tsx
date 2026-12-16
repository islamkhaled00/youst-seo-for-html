import { createFileRoute } from '@tanstack/react-router'
import { WebsitesFeature } from '@/features/websites'

export const Route = createFileRoute('/_authenticated/websites/')({
  component: WebsitesFeature,
})
