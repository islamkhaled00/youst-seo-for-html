import { createFileRoute } from '@tanstack/react-router'
import { IntegrationsFeature } from '@/features/integrations'

export const Route = createFileRoute('/_authenticated/integrations')({
  component: IntegrationsFeature,
})
