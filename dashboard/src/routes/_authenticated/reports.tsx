import { createFileRoute } from '@tanstack/react-router'
import { ReportsFeature } from '@/features/reports'

export const Route = createFileRoute('/_authenticated/reports')({
  component: ReportsFeature,
})
