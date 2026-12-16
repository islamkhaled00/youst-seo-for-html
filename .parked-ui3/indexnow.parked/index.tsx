import { useEffect, useMemo, useState } from 'react'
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
  Facts,
  GapNote,
  SiteScope,
  StateBadge,
  StateNotice,
  TypedSection,
} from '@/features/reports/shared/provider-state'
import { useIntegrationStatus, useGenerateIndexNowKey, useIndexNowVerify, useSubmitIndexNow } from '@/features/reports/shared/queries'
import { providerStateOf, type Outcome, type ProviderState } from '@/features/reports/shared/http'
import type { IndexNowStatus, IntegrationStatus, SubmissionAuditEntry } from '@/features/reports/shared/queries'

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

  const keyOutcome = useMemo<Outcome<IntegrationStatus['providers']['indexnow']> | undefined>(() => {
    if (!status.data) return undefined
    return { status: status.status, data: status.data.providers.indexnow, failure: null }
  }, [status.data, status.status])

  // The audit entry is the response's own record — appended, never reconstructed.
  useEffect(() => {
    const entry = submit.data?.data?.audit
    if (!entry) return
    setAudit((prev) => [entry, ...prev.filter((row) => row.at !== entry.at)])
  }, [submit.data])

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
  const submitState = submitOutcome ? providerStateOf(submitOutcome) : null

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
          <TypedSection outcome={keyOutcome} loading={status.isLoading} onRetry={() => void status.refetch()}>
            {() => {
              const data = status.data?.providers.indexnow || {}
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
                      { label: c('in.keyLength'), value: formatNumber(Number(data.keyLength) || 0, lang) },
                      { label: c('in.endpoint'), value: String(data.endpoint || '—'), ltr: true },
                      { label: 'indexGuaranteed', value: String(data.indexGuaranteed === false ? 'false' : '—'), ltr: true },
                    ]}
                  />
                </div>
              )
            }}
          </TypedSection>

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
              onClick={() => submit.mutate(urls.split(/\r?\n/).map((u) => u.trim()).filter(Boolean))}
            >
              {c('in.submit')}
            </Button>
            <EndpointTag>POST /api/v1/integrations/indexnow/submit</EndpointTag>
          </div>

          {submitOutcome?.failure ? (
            <p className='text-xs text-status-bad'>{submitOutcome.failure.code + ' — ' + submitOutcome.failure.message}</p>
          ) : null}
          {submitState && submitState !== 'ok' ? (
            <StateNotice
              state={submitState}
              detail={(submitOutcome?.data?.detail as string) || null}
              missing={(submitOutcome?.data?.missing as string[]) || []}
            />
          ) : null}
          {submitState === 'ok' ? (
            <div className='grid gap-1.5 rounded-lg border border-status-good/40 p-3 text-xs'>
              <div className='flex flex-wrap items-center gap-2'>
                <Badge variant='outline' className='border-status-good/40 text-status-good'>
                  {c('in.accepted')}
                </Badge>
                <span className='font-mono text-[11px]'>
                  <bdi dir='ltr'>HTTP {formatNumber(submitOutcome?.data?.httpStatus ?? null, lang)}</bdi>
                </span>
                <span className='text-muted-foreground'>
                  {c('in.urlCount')}: {formatNumber(submitOutcome?.data?.urlCount ?? null, lang)}
                </span>
              </div>
              {submitOutcome?.data?.keyValidationPending ? (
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
  const verifyState = verify ? (providerStateOf(verify) as ProviderState | null) : null
  return (
    <div className='grid gap-2'>
      {generate?.failure ? <p className='text-[11px] text-status-bad'>{generate.failure.code + ' — ' + generate.failure.message}</p> : null}
      {generate?.data?.error ? (
        <p className='text-[11px] text-status-bad'>
          {generate.data.error.code + ' — ' + generate.data.error.message}
        </p>
      ) : null}
      {generate?.data?.key ? (
        <p className='text-[11px] text-status-good'>
          {c('in.generate')}:{' '}
          <bdi dir='ltr' className='font-mono'>
            {generate.data.key}
          </bdi>
          {generate.data.keyLocation ? (
            <>
              {' · '}
              <bdi dir='ltr' className='font-mono text-muted-foreground'>
                {generate.data.keyLocation}
              </bdi>
            </>
          ) : null}
        </p>
      ) : null}

      {verify?.failure ? <p className='text-[11px] text-status-bad'>{verify.failure.code + ' — ' + verify.failure.message}</p> : null}
      {verifyState && verifyState !== 'ok' ? (
        <StateNotice
          state={verifyState}
          detail={(verify?.data?.detail as string) || null}
          missing={(verify?.data?.missing as string[]) || []}
        />
      ) : null}
      {verifyState === 'ok' ? (
        <p className='text-[11px] text-status-good'>
          {c('in.verify')}: <bdi dir='ltr'>{String(verify?.data?.keyLocation || '—')}</bdi>
        </p>
      ) : null}
    </div>
  )
}
