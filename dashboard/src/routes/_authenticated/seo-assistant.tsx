import { createFileRoute } from '@tanstack/react-router'
import { SeoAssistantHarness } from '@/features/seo-assistant/harness'

/**
 * `/seo-assistant` — the assistant beside an editable draft.
 *
 * Like `/content`, `/links` and `/sitemaps` this screen is a real product surface that is not in
 * the sidebar: the studio shell (STUDIO-1) mounts the same `SeoAssistant` component inside its SEO
 * inspector, and this route is where the component is exercised on its own.
 */
export const Route = createFileRoute('/_authenticated/seo-assistant')({
  component: SeoAssistantHarness,
})
