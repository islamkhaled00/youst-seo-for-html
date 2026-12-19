import { useMemo, useState } from 'react'
import { FolderGit2, GitPullRequest, KeyRound, ShieldCheck } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { formatDateTime, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { useCopy } from '@/features/reports/shared/copy'
import { dataOf, type Outcome } from '@/features/reports/shared/http'
import { EndpointTag, Facts } from '@/features/reports/shared/provider-state'
import {
  useClaimInstallation,
  useInstallationRepositories,
  useInstallations,
  useOpenSeoPr,
  type GitHubInstallation,
  type GitHubRepository,
  type SeoPrResult,
} from '@/features/reports/shared/queries'

/**
 * The environment variable names the App reads. Names only — never a value, never a path that
 * exists on this machine. Source: docs/EXTERNAL-CREDENTIALS.md §1.1 and config.mjs.
 */
const SETUP_ENV: { name: string; required: boolean; note: 'appId' | 'key' | 'secret' | 'optional' }[] = [
  { name: 'GITHUB_APP_ID', required: true, note: 'appId' },
  { name: 'GITHUB_APP_PRIVATE_KEY_PATH', required: false, note: 'key' },
  { name: 'GITHUB_APP_PRIVATE_KEY', required: false, note: 'key' },
  { name: 'GITHUB_WEBHOOK_SECRET', required: true, note: 'secret' },
  { name: 'GITHUB_API_BASE', required: false, note: 'optional' },
  { name: 'GITHUB_APP_SLUG', required: false, note: 'optional' },
]

const SETUP_EVENTS = ['installation', 'installation_repositories', 'repository']

/**
 * GitHub App — installation state, the live repository grant and the SEO pull-request workflow.
 *
 * No value on this screen is a promise about github.com. `configured` comes from the server, the
 * repository list is asked of GitHub on every call, and an unconfigured server is rendered as the
 * setup it needs, not as a connected badge.
 */
export function GithubFeature() {
  const { c, lang } = useCopy()
  const permissions = useAuthStore((s) => s.session?.permissions || [])
  const websites = useAuthStore((s) => s.session?.websites || [])
  const installations = useInstallations()

  const [openRepos, setOpenRepos] = useState<string | null>(null)
  const [claimId, setClaimId] = useState('')
  const [claimOrg, setClaimOrg] = useState('')
  const [installationId, setInstallationId] = useState('')
  const [repo, setRepo] = useState('')
  const [keyphrase, setKeyphrase] = useState('')

  const claim = useClaimInstallation()
  const seoPr = useOpenSeoPr()

  const outcome = installations.data
  // `GET /api/v1/github/installations` answers 200 with the payload, or an error body — no typed
  // provider state. So the payload is exactly the body of an ok answer.
  const data = dataOf(outcome)
  /** The claim endpoint answers `{ installation }` on success and an error body on refusal. */
  const claimBody = dataOf(claim.data)
  const rows = data?.rows || []
  const repositories = useInstallationRepositories(installationId || null)
  const granted = dataOf(repositories.data)?.rows || []
  const repoGranted = granted.some((entry) => entry.fullName === repo)
  const orgIds = useMemo(() => [...new Set(websites.map((w) => w.orgId).filter(Boolean))], [websites])
  const canManage = permissions.includes('website.manage')
  const canApply = permissions.includes('apply.run')

  const header = (
    <PageHeader
      title={c('gh.title')}
      description={c('gh.subtitle')}
      actions={<EndpointTag>GET /api/v1/github/installations</EndpointTag>}
    />
  )

  if (installations.isLoading && !data) {
    return (
      <div className='grid gap-5'>
        {header}
        <LoadingPanel rows={3} />
      </div>
    )
  }

  if (outcome && !outcome.ok) {
    return (
      <div className='grid gap-5'>
        {header}
        <ErrorPanel error={outcome.failure} onRetry={() => void installations.refetch()} />
      </div>
    )
  }

  const configured = !!data?.configured

  return (
    <div className='grid gap-5'>
      {header}
      <ol data-testid='github-steps' className='flex flex-wrap gap-2 text-xs text-muted-foreground'><li>1. {lang === 'ar' ? 'تطبيق GitHub' : 'GitHub App'}</li><li>→ 2. {lang === 'ar' ? 'التثبيت والمستودع' : 'Installation and repository'}</li><li>→ 3. {lang === 'ar' ? 'طلب سحب SEO' : 'SEO pull request'}</li></ol>

      <Card>
        <CardHeader>
          <CardTitle className='flex flex-wrap items-center gap-2 text-sm'>
            <FolderGit2 className='size-4' aria-hidden='true' />
            {c('gh.title')}
            <Badge
              variant='outline'
              className={cn('ms-auto border', configured ? 'border-status-good/40 text-status-good' : 'border-status-warning/50 text-status-warning')}
            >
              {configured ? c('gh.configured') : c('gh.notConfigured')}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <Facts
            rows={[
              { label: c('gh.storage'), value: `${String(data?.storage?.kind || '—')} · ${String(data?.storage?.from || '—')}`, ltr: true },
              { label: c('gh.pendingLabel'), value: formatNumber(data?.pending ?? null, lang) },
              { label: c('gh.installationsLabel'), value: formatNumber(data?.total ?? null, lang) },
            ]}
          />
          <div className='grid gap-1'>
            <p className='text-xs font-medium text-muted-foreground'>{c('gh.setupPerms')}</p>
            <ul className='flex flex-wrap gap-1.5'>
              {Object.entries(data?.permissions || {}).map(([scope, level]) => (
                <li key={scope}>
                  <Badge variant='outline' className='font-mono text-[10px]'>
                    <bdi dir='ltr'>
                      {scope}:{String(level)}
                    </bdi>
                  </Badge>
                </li>
              ))}
            </ul>
            <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('gh.tokenNote')}</p>
          </div>
          {!configured ? <p className='text-xs leading-relaxed text-muted-foreground'>{c('gh.notConfiguredBody')}</p> : null}
          {data?.installUrl ? <a href={data.installUrl} target='_blank' rel='noreferrer' className='text-xs underline'>{lang === 'ar' ? 'تثبيت تطبيق GitHub' : 'Install GitHub App'}</a> : null}
        </CardContent>
      </Card>

      {!configured ? (
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <KeyRound className='size-4' aria-hidden='true' />
              {c('gh.setupTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent className='grid gap-3'>
            <div className='grid gap-1.5'>
              <p className='text-xs font-medium text-muted-foreground'>{c('gh.setupEnv')}</p>
              <ul className='grid gap-1'>
                {SETUP_ENV.map((row) => (
                  <li key={row.name} className='flex flex-wrap items-baseline justify-between gap-2 rounded-md border px-2 py-1.5'>
                    <bdi dir='ltr' className='font-mono text-[11px] break-all'>
                      {row.name}
                    </bdi>
                    <Badge variant={row.required ? 'default' : 'outline'} className='text-[10px]'>
                      {row.required ? 'required' : row.note === 'key' ? 'one of these two' : 'optional'}
                    </Badge>
                  </li>
                ))}
              </ul>
              <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('gh.setupKeyNote')}</p>
            </div>

            <div className='grid gap-1.5'>
              <p className='text-xs font-medium text-muted-foreground'>{c('gh.setupEvents')}</p>
              <ul className='flex flex-wrap gap-1.5'>
                {SETUP_EVENTS.map((event) => (
                  <li key={event}>
                    <Badge variant='outline' className='font-mono text-[10px]'>
                      <bdi dir='ltr'>{event}</bdi>
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>

            <div className='grid gap-1.5'>
              <p className='text-xs font-medium text-muted-foreground'>{c('gh.setupWebhook')}</p>
              <EndpointTag>POST /api/v1/github/webhook · x-hub-signature-256 · x-github-delivery</EndpointTag>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{c('gh.installations')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          {(data?.pending ?? 0) > 0 ? (
            <p className='text-xs text-muted-foreground'>{c('gh.pending', { count: data?.pending ?? 0 })}</p>
          ) : null}

          {rows.length === 0 ? (
            <EmptyPanel title={c('gh.installationsEmpty')} body={c('gh.setupKeyNote')} />
          ) : (
            <ul className='grid gap-2'>
              {rows.map((row) => (
                <li key={installationKey(row)} className='grid gap-2 rounded-lg border p-2.5'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='min-w-0 truncate text-sm font-medium'>{String(row.accountLogin || '—')}</span>
                    {row.accountType ? (
                      <Badge variant='outline' className='text-[10px]'>
                        <bdi dir='ltr'>{String(row.accountType)}</bdi>
                      </Badge>
                    ) : null}
                    {row.suspended ? <Badge variant='destructive'>{c('gh.suspended')}</Badge> : null}
                    <span className='ms-auto flex items-center gap-2'>
                      <EndpointTag>
                        id {String(row.installationId ?? '—')} · {String(row.repositoryCount ?? 0)} repos
                      </EndpointTag>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => setOpenRepos(openRepos === installationKey(row) ? null : installationKey(row))}
                      >
                        {c('gh.repos')}
                      </Button>
                    </span>
                  </div>
                  <Facts
                    rows={[
                      { label: c('gh.selection'), value: String(row.repositorySelection || '—'), ltr: true },
                      { label: c('gh.created'), value: formatDateTime(row.createdAt, lang) },
                      { label: c('gh.claimed'), value: row.claimed ? c('gh.yes') : c('gh.no') },
                    ]}
                  />
                  {openRepos === installationKey(row) ? (
                    <Repositories installationId={installationKey(row)} />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('gh.reposNote')}</p>
        </CardContent>
      </Card>

      <div className='grid gap-5 lg:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <ShieldCheck className='size-4' aria-hidden='true' />
              {c('gh.claimTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent className='grid gap-2'>
            <p className='text-xs leading-relaxed text-muted-foreground'>{c('gh.claimBody')}</p>
            <div className='grid gap-1.5'>
              <Label htmlFor='claim-id' className='text-xs'>
                {c('gh.claimId')}
              </Label>
              <Input
                id='claim-id'
                dir='ltr'
                value={claimId}
                onChange={(event) => setClaimId(event.target.value)}
                className='font-mono text-xs'
                placeholder='12345678'
              />
            </div>
            <div className='grid gap-1.5'>
              <Label className='text-xs'>{c('gh.claimOrg')}</Label>
              {orgIds.length > 1 ? (
                <Select value={claimOrg || undefined} onValueChange={setClaimOrg}>
                  <SelectTrigger size='sm'>
                    <SelectValue placeholder={c('gh.claimOrg')} />
                  </SelectTrigger>
                  <SelectContent>
                    {orgIds.map((orgId) => (
                      <SelectItem key={orgId} value={orgId}>
                        <bdi dir='ltr' className='font-mono text-[11px]'>
                          {orgId}
                        </bdi>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className='font-mono text-[11px]'>
                  <bdi dir='ltr'>{orgIds[0] || '—'}</bdi>
                </p>
              )}
            </div>
            <Button
              size='sm'
              className='w-fit'
              disabled={!canManage || claim.isPending || !claimId.trim()}
              title={!canManage ? c('gh.needsPermission') : undefined}
              onClick={() => claim.mutate({ id: claimId.trim(), orgId: claimOrg || orgIds[0] || '' })}
            >
              {c('gh.claimAction')}
            </Button>
            {!canManage ? <p className='text-[11px] text-muted-foreground'>{c('gh.needsPermission')}</p> : null}
            {claim.data && !claim.data.ok ? (
              <p className='text-[11px] text-status-bad'>{claim.data.failure.code + ' — ' + claim.data.failure.message}</p>
            ) : null}
            {claimBody?.error ? (
              <p className='text-[11px] text-status-bad'>
                {claimBody.error.code + ' — ' + claimBody.error.message}
              </p>
            ) : null}
            {claimBody?.installation ? (
              <p className='text-[11px] text-status-good'>
                {c('gh.claimTitle')}: <bdi dir='ltr'>{claimBody.installation.installationId}</bdi>
              </p>
            ) : null}
            <EndpointTag>POST /api/v1/github/installations/:id/claim</EndpointTag>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <GitPullRequest className='size-4' aria-hidden='true' />
              {c('gh.prTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent className='grid gap-2'>
            {!configured || rows.length === 0 ? <p data-testid='github-pr-blocked' className='text-xs text-muted-foreground'>{c('gh.prBlocked')}</p> : <>
            <div className='grid gap-1.5'>
              <Label className='text-xs'>{c('gh.claimId')}</Label>
              {rows.length > 0 ? (
                <Select value={installationId || undefined} onValueChange={setInstallationId}>
                  <SelectTrigger size='sm'>
                    <SelectValue placeholder={c('gh.claimId')} />
                  </SelectTrigger>
                  <SelectContent>
                    {rows.map((row) => (
                      <SelectItem key={installationKey(row)} value={installationKey(row)}>
                        <bdi dir='ltr' className='font-mono text-[11px]'>
                          {installationKey(row)} · {String(row.accountLogin || '')}
                        </bdi>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input dir='ltr' value={installationId} onChange={(event) => setInstallationId(event.target.value)} className='font-mono text-xs' />
              )}
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='pr-repo' className='text-xs'>
                {c('gh.repo')}
              </Label>
              <Select value={repo || undefined} onValueChange={setRepo} disabled={!installationId || !granted.length}>
                <SelectTrigger id='pr-repo'><SelectValue placeholder={c('gh.repo')} /></SelectTrigger>
                <SelectContent>{granted.filter((r) => r.fullName).map((r) => <SelectItem key={r.fullName} value={r.fullName as string}>{r.fullName}</SelectItem>)}</SelectContent>
              </Select>
              {repositories.data && !repositories.data.ok ? <ErrorPanel error={repositories.data.failure} /> : null}
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='pr-keyphrase' className='text-xs'>
                {c('gh.keyphrase')}
              </Label>
              <Input id='pr-keyphrase' value={keyphrase} onChange={(event) => setKeyphrase(event.target.value)} className='text-xs' />
            </div>
            <Button
              size='sm'
              className='w-fit'
              disabled={!canApply || seoPr.isPending || !installationId.trim() || !repoGranted}
              title={!canApply ? c('gh.needsPermission') : undefined}
              onClick={() => seoPr.mutate({ installationId: installationId.trim(), repo: repo.trim(), keyphrase: keyphrase.trim() })}
            >
              {c('gh.prAction')}
            </Button>
            {!installationId.trim() ? <p className='text-[11px] text-muted-foreground'>{c('gh.prBlocked')}</p> : null}
            {!canApply ? <p className='text-[11px] text-muted-foreground'>{c('gh.needsPermission')}</p> : null}
            <SeoPrResultPanel outcome={seoPr.data} />
            <EndpointTag>POST /api/v1/github/repositories/:owner/:repo/seo-pr</EndpointTag>
            </>}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

/** The live grant list — asked of GitHub on every call, with its own typed refusal. */
function Repositories({ installationId }: { installationId: string }) {
  const { c } = useCopy()
  const query = useInstallationRepositories(installationId)

  if (query.isLoading && !query.data) return <p className='text-xs text-muted-foreground'>{c('common.loading')}</p>
  if (query.data && !query.data.ok) {
    return <p className='text-[11px] text-status-bad'>{query.data.failure.code + ' — ' + query.data.failure.message}</p>
  }
  const rows: GitHubRepository[] = dataOf(query.data)?.rows ?? []
  if (!rows.length) return <p className='text-xs text-muted-foreground'>{c('gh.reposNone')}</p>

  return (
    <ul className='grid gap-1'>
      {rows.map((repo, index) => (
        <li key={String(repo.id ?? repo.fullName ?? index)} className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs'>
          <bdi dir='ltr' className='min-w-0 break-all'>
            {String(repo.fullName || '—')}
          </bdi>
          <span className='flex items-center gap-1.5 text-muted-foreground'>
            {repo.private ? (
              <Badge variant='outline' className='text-[10px]'>
                private
              </Badge>
            ) : null}
            <bdi dir='ltr' className='font-mono text-[10px]'>
              {String(repo.defaultBranch || '—')}
            </bdi>
          </span>
        </li>
      ))}
    </ul>
  )
}

function SeoPrResultPanel({ outcome }: { outcome: Outcome<SeoPrResult> | undefined }) {
  const { c } = useCopy()
  if (!outcome) return null
  if (!outcome.ok) {
    return <p className='text-[11px] text-status-bad'>{outcome.failure.code + ' — ' + outcome.failure.message}</p>
  }
  const body = outcome.data
  if (!body) return null
  if (body.error) return <p className='text-[11px] text-status-bad'>{body.error.code + ' — ' + body.error.message}</p>

  const opened = body.status === 'opened'
  const unchanged = body.status === 'no-change'
  const refused = body.status === 'refused'
  return (
    <div className='grid gap-1 rounded-md border p-2'>
      <p
        className={cn(
          'text-xs font-medium',
          opened ? 'text-status-good' : unchanged ? 'text-muted-foreground' : refused ? 'text-status-warning' : 'text-foreground'
        )}
      >
        {opened ? c('gh.prResultOpened') : unchanged ? c('gh.prResultUnchanged') : refused ? c('gh.prResultRefused') : String(body.status || '—')}
      </p>
      {body.code ? (
        <p className='font-mono text-[10px]'>
          <bdi dir='ltr'>{body.code}</bdi>
        </p>
      ) : null}
      {body.branch ? (
        <p className='text-[11px] text-muted-foreground'>
          {c('gh.branch')}: <bdi dir='ltr'>{body.branch}</bdi>
        </p>
      ) : null}
      {body.files?.length ? (
        <p className='text-[11px] text-muted-foreground'>
          {c('gh.files')}: <bdi dir='ltr'>{body.files.map((file) => file.path).join(', ')}</bdi>
        </p>
      ) : null}
      {body.pullRequest?.url ? (
        <a
          href={body.pullRequest.url}
          target='_blank'
          rel='noreferrer'
          className='text-[11px] text-foreground underline underline-offset-4'
        >
          {c('gh.prUrl')} #{body.pullRequest.number}
        </a>
      ) : null}
    </div>
  )
}

/** A stable key for one installation: the id the API returns, never the account name. */
function installationKey(row: GitHubInstallation): string {
  return row.installationId
}
