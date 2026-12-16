import { createFileRoute } from '@tanstack/react-router'
import { SchemaFeature } from '@/features/schema'

export const Route = createFileRoute('/_authenticated/schema')({
  component: SchemaFeature,
})
