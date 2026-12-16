import { useState } from 'react'
import { Info, KeyRound, Send, ShieldQuestion } from 'lucide-react'
import { useSiteContext } from '@/context/site-provider'
import { formatDateTime, formatNumber } from '@/lib/format'
import { PageHeader } from '@/components/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCopy } from '@/features/reports/shared/copy'
import {
  EndpointTag,
  EnvSetup,
  Facts,
  GapNote,
  ProviderSection,
  SiteScope,
  StateBadge,
  StateNotice,
} from '@/features/reports/shared/provider-state'
import {
  useGenerateIndexNowKey,
  useIndexNowVerify,
  useIntegrationStatus,
  useSubmitIndexNow,
  type IndexNowStatus,
  type SubmissionAuditEntry,
} from '@/features/reports/shared/queries'
import { dataOf, providerStateOf, type FlattenedProvider, type Outcome } from '@/features/reports/shared/http'

/**
 * IndexNow — the key state, what the server accepted, and the audit trail of this session.
 *
 * The one sentence that governs this whole screen: a successful submission means the URL list was
 * *accepted*, never that the page is indexed. A 202 also means the provider is still validating the
 * key. Both facts are printed next to the result instead of a green "done".
 */
export function IndexNowFeature() {
  const { c, lang } = useCopy()
  const { siteId, isLoading: sitesLoading } = useSiteContext()

  const [wantedVerify, setWantedVerify] = useState(false)
  const [urls, setUrls] = useState('')
  const [audit, setAudit] = useState<SubmissionAuditEntry[]>([])

  const status = useIntegrationStatus(siteId)
  const verify = useIndexNowVerify(siteId, wantedVerify)
  const generate = useGenerateIndexNowKey(siteId)
  const submit = useSubmitIndexNow(siteId)

  // The status payload carries the IndexNow provider answer; `null` means the request itself has not
  // answered yet, which is a different fact from "no key is configured".
  const indexnow = status.data && status.data.ok ? status.data.data.providers.indexnow : null

  const header = (
    <PageHeader
      title={c('in.title')}
      description={c('in.subtitle')}
      actions={<EndpointTag>GET /api/v1/integrations/status · indexnow/verify · indexnow/submit</EndpointTag>}
    />
  )

  if (!siteId && !sitesLoading) {
    return (
      <div className='grid gap-5'>
        {header}
        <p className='text-sm text-muted-foreground'>{c('common.noSite')}</p>
      </div>
    )
  }

  const submitOutcome = submit.data
  const submitBody = dataOf(submitOutcome)
  const submitState = providerStateOf(submitOutcome)

  return (
    <div className='grid gap-5'>
      {header}

      <div className='flex flex-wrap items-center gap-2'>
        <SiteScope />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <KeyRound className='size-4' aria-hidden='true' />
            {c('in.keyTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <ProviderSection outcome={status.data} provider={indexnow} loading={status.isLoading} onRetry={() => void status.refetch()}>
            {() => {
              const data: Partial<FlattenedProvider> = indexnow ?? {}
              return (
                <div className='grid gap-2'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <StateBadge state='ok' />
                    <span className='font-mono text-[11px] text-muted-foreground'>
                      <bdi dir='ltr'>{String(data.host || '—')}</bdi>
                    </span>
                  </div>
                  <Facts
                    rows={[
                      { label: c('in.host'), value: String(data.host || '—'), ltr: true },
                      { label: c('in.keyLocation'), value: String(data.keyLocation || '—'), ltr: true },
                      { label: c('in.keyLength'), value: formatNumber(typeof data.keyLength === 'number' ? data.keyLength : null, lang) },
                      { label: c('in.endpoint'), value: String(data.endpoint || '—'), ltr: true },
                      { label: 'indexGuaranteed', value: String(data.indexGuaranteed === false ? 'false' : '—'), ltr: true },
                    ]}
                  />
                </div>
              )
            }}
          </ProviderSection>

          <div className='flex flex-wrap items-center gap-2'>
            <Button size='sm' variant='outline' disabled={generate.isPending} onClick={() => generate.mutate()}>
              {c('in.generate')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={verify.isFetching}
              onClick={() => {
                setWantedVerify(true)
                void verify.refetch()
              }}
            >
              {c('in.verify')}
            </Button>
          </div>

          <KeyActionResults
            generate={generate.data}
            verify={verify.data}
          />

          <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('in.generateNote')}</p>
          <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('in.keyBody')}</p>
          <EndpointTag>GET /api/v1/integrations/indexnow/verify</EndpointTag>
          <EnvSetup
            title={c('setup.envTitle')}
            rows={[
              {
                name: 'YOUST_INDEXNOW_KEY',
                requirement: c('setup.required'),
                purpose: c('in.setupKeyPurpose'),
              },
              {
                name: 'YOUST_INTEGRATIONS_KEY',
                requirement: c('setup.optional'),
                purpose: c('in.setupVaultPurpose'),
              },
            ]}
            note={c('in.setupNote')}
          />
        </CardContent>
      </Card>

      <GapNote title={c('in.keyTitle')} body={c('in.kvFileGap')} missing={c('in.kvFileGapEndpoint')} />

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <Send className='size-4' aria-hidden='true' />
            {c('in.submitTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <p className='text-xs leading-relaxed text-muted-foreground'>{c('in.submitBody')}</p>
          <label className='grid gap-1.5'>
            <span className='text-xs font-medium'>{c('in.urls')}</span>
            <textarea
              dir='ltr'
              value={urls}
              onChange={(event) => setUrls(event.target.value)}
              rows={4}
              spellCheck={false}
              className='w-full rounded-md border bg-transparent px-2 py-1.5 font-mono text-[11px] leading-relaxed shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50'
              placeholder={'https://example.com/\nhttps://example.com/about/'}
            />
          </label>
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              size='sm'
              disabled={submit.isPending || !urls.trim()}
              onClick={() =>
                submit.mutate(
                  urls
                    .split(/\r?\n/)
                    .map((u) => u.trim())
                    .filter(Boolean),
                  {
                    onSuccess: (outcome) => {
                      // The audit entry is the response's own record — appended, never reconstructed.
                      const entry = dataOf(outcome)?.audit
                      if (entry) setAudit((prev) => [entry, ...prev.filter((row) => row.at !== entry.at)])
                    },
                  }
                )
              }
            >
              {c('in.submit')}
            </Button>
            <EndpointTag>POST /api/v1/integrations/indexnow/submit</EndpointTag>
          </div>

          {submitOutcome && !submitOutcome.ok ? (
            <p className='text-xs text-status-bad'>{submitOutcome.failure.code + ' — ' + submitOutcome.failure.message}</p>
          ) : null}
          {submitState && submitState !== 'ok' ? (
            <StateNotice
              state={submitState}
              detail={submitBody?.detail ?? submitBody?.reason ?? null}
              missing={Array.isArray(submitBody?.missing) ? submitBody.missing : []}
            />
          ) : null}
          {submitState === 'ok' ? (
            <div className='grid gap-1.5 rounded-lg border border-status-good/40 p-3 text-xs'>
              <div className='flex flex-wrap items-center gap-2'>
                <Badge variant='outline' className='border-status-good/40 text-status-good'>
                  {c('in.accepted')}
                </Badge>
                <span className='font-mono text-[11px]'>
                  <bdi dir='ltr'>HTTP {formatNumber(submitBody?.httpStatus ?? null, lang)}</bdi>
                </span>
                <span className='text-muted-foreground'>
                  {c('in.urlCount')}: {formatNumber(submitBody?.urlCount ?? null, lang)}
                </span>
              </div>
              {submitBody?.keyValidationPending ? (
                <p className='text-status-warning'>{c('in.keyValidationPending')}</p>
              ) : null}
              <p className='font-medium'>{c('in.notIndexed')}</p>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{c('in.auditTitle')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-2'>
          <p className='text-xs leading-relaxed text-muted-foreground'>{c('in.auditBody')}</p>
          {audit.length === 0 ? (
            <p className='text-xs text-muted-foreground'>{c('in.empty')}</p>
          ) : (
            <ul className='grid gap-1.5'>
              {audit.map((entry) => (
                <li key={entry.at + entry.urlCount} className='grid gap-1 rounded-md border px-2 py-1.5 text-xs'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <span className='font-medium'>{String(entry.state || '—')}</span>
                    <span className='text-muted-foreground'>{formatDateTime(entry.at, lang)}</span>
                  </div>
                  <div className='flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-muted-foreground'>
                    <span>
                      <bdi dir='ltr'>{entry.host || '—'}</bdi>
                    </span>
                    <span>
                      urls <bdi dir='ltr'>{String(entry.urlCount)}</bdi>
                    </span>
                    <span>
                      http <bdi dir='ltr'>{String(entry.httpStatus ?? '—')}</bdi>
                    </span>
                    <span>
                      attempts <bdi dir='ltr'>{String(entry.attempts)}</bdi>
                    </span>
                  </div>
                  {entry.keyLocation ? (
                    <p className='font-mono text-[10px] text-muted-foreground'>
                      <bdi dir='ltr'>{entry.keyLocation}</bdi>
                    </p>
                  ) : null}
                  {entry.detail ? <p className='text-[11px] text-muted-foreground'>{entry.detail}</p> : null}
                </li>
              ))}
            </ul>
          )}
          <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('in.auditSessionOnly')}</p>
          <EndpointTag>{c('in.auditGap')}</EndpointTag>
        </CardContent>
      </Card>

      <Card>
        <CardContent className='flex items-start gap-2 py-4 text-xs text-muted-foreground'>
          <ShieldQuestion className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
          <div className='grid gap-1'>
            <p className='font-medium text-foreground'>{c('in.notIndexed')}</p>
            <p>{c('in.googleNote')}</p>
            <p>{c('in.hostNote')}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className='flex items-start gap-2 py-4 text-xs text-muted-foreground'>
          <Info className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
          <p>{c('in.verifyNote')}</p>
        </CardContent>
      </Card>
    </div>
  )
}

/** The two key actions answer with their own typed state — shown as they come. */
function KeyActionResults({
  generate,
  verify,
}: {
  generate: Outcome<{ state: string; key?: string; keyLocation?: string; error?: { code: string; message: string } }> | undefined
  verify: Outcome<IndexNowStatus> | undefined
}) {
  const { c } = useCopy()
  const generateBody = dataOf(generate)
  const verifyBody = dataOf(verify)
  const verifyState = providerStateOf(verify)
  return (
    <div className='grid gap-2'>
      {generate && !generate.ok ? (
        <p className='text-[11px] text-status-bad'>{generate.failure.code + ' — ' + generate.failure.message}</p>
      ) : null}
      {generateBody?.error ? (
        <p className='text-[11px] text-status-bad'>
          {generateBody.error.code + ' — ' + generateBody.error.message}
        </p>
      ) : null}
      {generateBody?.key ? (
        <p className='text-[11px] text-status-good'>
          {c('in.generate')}:{' '}
          <bdi dir='ltr' className='font-mono'>
            {generateBody.key}
          </bdi>
          {generateBody.keyLocation ? (
            <>
              {' · '}
              <bdi dir='ltr' className='font-mono text-muted-foreground'>
                {generateBody.keyLocation}
              </bdi>
            </>
          ) : null}
        </p>
      ) : null}

      {verify && !verify.ok ? (
        <p className='text-[11px] text-status-bad'>{verify.failure.code + ' — ' + verify.failure.message}</p>
      ) : null}
      {verifyState && verifyState !== 'ok' ? (
        <StateNotice
          state={verifyState}
          detail={verifyBody?.detail ?? verifyBody?.reason ?? null}
          missing={Array.isArray(verifyBody?.missing) ? verifyBody.missing : []}
        />
      ) : null}
      {verifyState === 'ok' ? (
        <p className='text-[11px] text-status-good'>
          {c('in.verify')}: <bdi dir='ltr'>{String(verifyBody?.keyLocation || '—')}</bdi>
        </p>
      ) : null}
    </div>
  )
}
