import { createFileRoute } from '@tanstack/react-router'
import { GithubFeature } from '@/features/github'

export const Route = createFileRoute('/_authenticated/github')({
  component: GithubFeature,
})
