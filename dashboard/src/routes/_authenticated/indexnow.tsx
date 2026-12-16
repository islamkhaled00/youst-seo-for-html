import { createFileRoute } from '@tanstack/react-router'
import { IndexNowFeature } from '@/features/indexnow'

export const Route = createFileRoute('/_authenticated/indexnow')({
  component: IndexNowFeature,
})
