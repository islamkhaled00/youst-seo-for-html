import { createFileRoute } from '@tanstack/react-router'
import { AuditFeature } from '@/features/audit'
import { auditSearchSchema } from '@/features/audit/search'

/**
 * `/audit` — the Website SEO Audit.
 *
 * The search schema is permissive: filters, the sort and the "jump to a finding" target arrive in
 * the query string, and a hand-edited value must degrade to the default rather than break the
 * screen (`resolveSearch` in `features/audit/search.ts` decides what is valid).
 */
export const Route = createFileRoute('/_authenticated/audit')({
  validateSearch: (search) => auditSearchSchema.parse(search),
  component: AuditFeature,
})
