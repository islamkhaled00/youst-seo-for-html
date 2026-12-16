import { createFileRoute } from '@tanstack/react-router'
import { SitemapsFeature } from '@/features/sitemaps'

export const Route = createFileRoute('/_authenticated/sitemaps')({
  component: SitemapsFeature,
})
