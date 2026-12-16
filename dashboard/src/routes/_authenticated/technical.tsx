import { createFileRoute } from '@tanstack/react-router'
import { TechnicalFeature } from '@/features/technical'

export const Route = createFileRoute('/_authenticated/technical')({
  component: TechnicalFeature,
})
