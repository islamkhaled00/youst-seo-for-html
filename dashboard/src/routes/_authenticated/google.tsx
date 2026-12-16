import { createFileRoute } from '@tanstack/react-router'
import { GoogleFeature } from '@/features/google'

export const Route = createFileRoute('/_authenticated/google')({
  component: GoogleFeature,
})
