import { createFileRoute } from '@tanstack/react-router'
import { DashboardFeature } from '@/features/dashboard'

export const Route = createFileRoute('/_authenticated/')({
  component: DashboardFeature,
})
