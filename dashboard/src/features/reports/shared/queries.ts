/**
 * One query key set and one `useOutcome` wrapper for the four integration surfaces.
 *
 * Nothing here throws on a provider refusal: `request()` classifies the body first, so a typed
 * `needs_credentials` reaches the screen as data and react-query treats it as a successful fetch.
 * That is deliberate — a provider refusal is an answer, and retrying it automatically would only
 * hide it.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getOutcome, postOutcome, type FlattenedProvider, type Outcome } from './http'

/** Re-exported so every screen imports the provider-answer type from one place. */
export type { FlattenedProvider }

export type IntegrationStatus = {
  websiteId: string
  baseUrl: string | null
  providers: { gsc: FlattenedProvider; psi: FlattenedProvider; indexnow: FlattenedProvider }
  sitemap: { state: string; kind: string; count: number; excluded: number; parts: number }
  robots: { state: string; errors: unknown[]; warnings: unknown[]; sitemaps: string[] }
}

export type Opportunity = {
  id: string
  type: string
  severity: 'high' | 'medium' | 'low' | string
  title: string
  url: string | null
  query: string | null
  evidence: { clicks: number | null; impressions: number | null; ctr: number | null; position: number | null; urls?: string[] }
  recommendation: string
  state: 'confirmed' | 'heuristic' | string
  limitation: string
}

export type OpportunitiesReport = {
  websiteId?: string
  state: 'ok' | 'needs_credentials' | 'rate_limited' | 'unavailable'
  detail?: string | null
  missing?: string[]
  opportunities: Opportunity[]
  checked: number
  skipped: { id: string | null; reason: string }[]
  thresholds: Record<string, number>
  range?: { startDate: string; endDate: string } | null
  summary?: { state: string; total: number; byType: Record<string, number>; bySeverity: Record<string, number> }
}

export type GscReport = {
  state: string
  detail?: string | null
  missing?: string[]
  property?: string
  startDate?: string
  endDate?: string
  dimensions?: string[]
  rowCount?: number
  rows?: { keys: string[]; clicks: number | null; impressions: number | null; ctr: number | null; position: number | null }[]
  propertyWarning?: FlattenedProvider
}

export type GscSite = { property: string; permissionLevel: string | null }

export type VitalsLab = {
  performance: number | null
  seo: number | null
  accessibility: number | null
  bestPractices: number | null
  metrics: Record<string, number | null>
  missing: string[]
  lighthouseVersion: string | null
}

export type VitalsField = {
  scope: string | null
  formFactor: string | null
  target: string | null
  collectionPeriod: { firstDate?: { year: number; month: number; day: number }; lastDate?: { year: number; month: number; day: number } } | null
  overall: string | null
  metrics: Record<string, { code: string; p75: number | null; good: number | null; needsWork: number | null; poor: number | null; rating: string }>
}

export type Vitals = {
  state: string
  detail?: string | null
  missing?: string[]
  url?: string
  strategy?: string
  lab?: VitalsLab | null
  field?: VitalsField | null
  fieldState?: string
  fieldReason?: string | null
  labSource?: string
  fieldSource?: string | null
  cached?: boolean
  scope?: string
  target?: string | null
  collectionPeriod?: VitalsField['collectionPeriod']
  overall?: string | null
  metrics?: VitalsField['metrics']
}

export type IndexNowStatus = {
  state: string
  detail?: string | null
  reason?: string | null
  missing?: string[]
  host?: string
  keyLocation?: string
  keyLength?: number
  endpoint?: string
  indexGuaranteed?: boolean
  checked?: boolean
}

export type SubmissionAuditEntry = {
  at: string
  provider: string
  state: string | null
  host: string | null
  keyLocation: string | null
  urlCount: number
  urls: string[]
  truncatedUrls: boolean
  attempts: number
  delaysMs: number[]
  httpStatus: number | null
  detail: string | null
}

export type IndexNowSubmit = {
  state: string
  detail?: string | null
  reason?: string | null
  missing?: string[]
  accepted?: boolean
  httpStatus?: number
  keyValidationPending?: boolean
  urlCount?: number
  host?: string
  keyLocation?: string
  note?: string
  audit?: SubmissionAuditEntry | null
}

/**
 * One row of `GET /api/v1/github/installations`, i.e. exactly what
 * `describeInstallation()` (packages/youst-github/src/installations.mjs) returns.
 */
export type GitHubInstallation = {
  installationId: string
  orgId: string | null
  accountLogin: string | null
  accountType: string | null
  repositorySelection: string | null
  repositories: { id: string | null; fullName: string | null; private: boolean }[]
  repositoryCount: number
  suspended: boolean
  suspendedAt: string | null
  claimed: boolean
  createdAt: string | null
  updatedAt?: string | null
  source?: string | null
}

export type GitHubInstallations = {
  configured: boolean
  installUrl?: string | null
  storage: { kind: string; from: string }
  permissions: Record<string, string>
  rows: GitHubInstallation[]
  total: number
  pending: number
}

/** One row of `GET /api/v1/github/installations/:id/repositories` (`normaliseRepo`). */
export type GitHubRepository = {
  id: string | null
  fullName: string | null
  private: boolean
  defaultBranch: string | null
  permissions?: Record<string, boolean> | null
}

export const keys = {
  status: (siteId: string) => ['int-status', siteId] as const,
  opportunities: (siteId: string, dimension: string) => ['int-opportunities', siteId, dimension] as const,
  gscSites: (siteId: string) => ['int-gsc-sites', siteId] as const,
  gscReport: (siteId: string, dimension: string) => ['int-gsc-report', siteId, dimension] as const,
  vitals: (siteId: string, url: string, scope: string, strategy: string) =>
    ['int-vitals', siteId, url, scope, strategy] as const,
  indexnowVerify: (siteId: string) => ['int-indexnow-verify', siteId] as const,
  installations: ['int-github-installations'] as const,
  repositories: (installationId: string) => ['int-github-repos', installationId] as const,
}

function useOutcome<T>(key: readonly unknown[], url: string | null, enabled = true) {
  return useQuery({
    queryKey: key,
    queryFn: () => getOutcome<T>(url as string),
    enabled: enabled && !!url,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

const withSite = (path: string, siteId: string) =>
  '/v1/integrations/' + path + (path.includes('?') ? '&' : '?') + 'websiteId=' + encodeURIComponent(siteId)

/* ------------------------------------------------------------------ reports ---- */

export function useIntegrationStatus(siteId: string | null) {
  return useOutcome<IntegrationStatus>(keys.status(siteId || ''), siteId ? withSite('status', siteId) : null)
}

export function useOpportunities(siteId: string | null, dimension: 'query' | 'page' | 'querypage') {
  return useOutcome<OpportunitiesReport>(
    keys.opportunities(siteId || '', dimension),
    siteId ? withSite('opportunities?dimension=' + dimension, siteId) : null
  )
}

/* ------------------------------------------------------------------- google ---- */

export function useGscReport(siteId: string | null, dimension: 'query' | 'page' | 'querypage') {
  return useOutcome<GscReport>(
    keys.gscReport(siteId || '', dimension),
    siteId ? withSite('search-console/report?dimension=' + dimension + '&rowLimit=100', siteId) : null
  )
}

/** The property list. A 200 body is a bare array (see the note in the Google section). */
export function useGscSites(siteId: string | null, enabled: boolean) {
  return useOutcome<GscSite[] | FlattenedProvider>(
    keys.gscSites(siteId || ''),
    siteId ? withSite('search-console/sites', siteId) : null,
    enabled
  )
}

export function useVitals(
  siteId: string | null,
  { url, scope, strategy, enabled }: { url: string | null; scope: 'page' | 'origin'; strategy: 'mobile' | 'desktop'; enabled: boolean }
) {
  const path =
    'vitals?scope=' + scope + '&strategy=' + strategy + (url ? '&url=' + encodeURIComponent(url) : '')
  return useOutcome<Vitals>(keys.vitals(siteId || '', url || '', scope, strategy), siteId ? withSite(path, siteId) : null, enabled)
}

export function useSetGscProperty(siteId: string | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (property: string) =>
      postOutcome<{ state: string; property?: string; detail?: string; error?: { code: string; message: string } }>(
        withSite('search-console/property', siteId as string),
        { property }
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.status(siteId || '') })
      void client.invalidateQueries({ queryKey: keys.gscSites(siteId || '') })
    },
  })
}

/* ---------------------------------------------------------------- indexnow ---- */

export function useIndexNowVerify(siteId: string | null, enabled: boolean) {
  return useOutcome<IndexNowStatus>(keys.indexnowVerify(siteId || ''), siteId ? withSite('indexnow/verify', siteId) : null, enabled)
}

export function useGenerateIndexNowKey(siteId: string | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () =>
      postOutcome<{ state: string; key?: string; keyLocation?: string; error?: { code: string; message: string } }>(
        withSite('indexnow/key', siteId as string)
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.status(siteId || '') })
    },
  })
}

export function useSubmitIndexNow(siteId: string | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (urls: string[]) => postOutcome<IndexNowSubmit>(withSite('indexnow/submit', siteId as string), { urls }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.indexnowVerify(siteId || '') })
    },
  })
}

/* ------------------------------------------------------------------ github ---- */

export function useInstallations(enabled = true) {
  return useOutcome<GitHubInstallations>(keys.installations, '/v1/github/installations', enabled)
}

export function useInstallationRepositories(installationId: string | null) {
  return useOutcome<{ installationId: string; rows: GitHubRepository[]; total: number }>(
    keys.repositories(installationId || ''),
    installationId ? '/v1/github/installations/' + encodeURIComponent(installationId) + '/repositories' : null
  )
}

export function useClaimInstallation() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; orgId: string }) =>
      postOutcome<{ installation?: GitHubInstallation; error?: { code: string; message: string } }>(
        '/v1/github/installations/' + encodeURIComponent(input.id) + '/claim',
        { orgId: input.orgId }
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.installations })
    },
  })
}

export type SeoPrResult = {
  status?: string
  code?: string
  structure?: string | null
  evidence?: string[] | null
  branch?: string | null
  base?: string | null
  commitSha?: string | null
  pullRequest?: { number?: number; url?: string; title?: string; head?: string; base?: string } | null
  files?: { path: string; changed: string[]; notes?: string[] }[]
  scanned?: { path: string; status: string; reason?: string }[]
  error?: { code: string; message: string }
  requestId?: string
  [key: string]: unknown
}

export function useOpenSeoPr() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { installationId: string; repo: string; keyphrase: string }) =>
      postOutcome<SeoPrResult>(
        '/v1/github/repositories/' +
          input.repo
            .split('/')
            .map((part) => encodeURIComponent(part))
            .join('/') +
          '/seo-pr',
        { installationId: input.installationId, keyphrase: input.keyphrase }
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.installations })
    },
  })
}

export type { Outcome }
