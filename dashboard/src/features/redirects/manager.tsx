import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, get, post } from '@/lib/api'
import { useI18n } from '@/i18n'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type Rule = { line: number; from: string; to: string; status: number }
type RuleList = { rules: Rule[]; problems: { from: string; problem: string }[]; counts: { total: number; moved301: number; temporary302: number; gone410: number } }
const endpoint = (siteId: string) => '/v1/websites/' + encodeURIComponent(siteId) + '/redirects'

/** Per-website _redirects manager. The server owns validation, RBAC, CSRF and the shared matcher. */
export function RedirectManager({ siteId }: { siteId: string | null }) {
  const { lang, t } = useI18n()
  const client = useQueryClient()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [status, setStatus] = useState('301')
  const key = ['website-redirects', siteId]
  const rules = useQuery({ queryKey: key, queryFn: () => get<RuleList>(endpoint(siteId as string)), enabled: !!siteId, retry: false })
  const add = useMutation({
    mutationFn: () => post<RuleList>(endpoint(siteId as string), { from, to, status: Number(status) }),
    onSuccess: () => { setFrom(''); setTo(''); void client.invalidateQueries({ queryKey: key }) },
  })
  const remove = useMutation({
    mutationFn: (line: number) => api.delete<RuleList>(endpoint(siteId as string) + '/' + line).then((r) => r.data),
    onSuccess: () => void client.invalidateQueries({ queryKey: key }),
  })
  return <div className='grid gap-5'>
    <PageHeader title={t('nav.redirects')} description={lang === 'ar' ? 'قواعد _redirects لهذا الموقع، تُطبّق على المسارات العامة.' : 'Per-website _redirects rules applied to public paths.'} />
    {!siteId ? <EmptyPanel title={t('pages.selectSite')} body='' /> : rules.isLoading ? <LoadingPanel rows={3} /> : rules.error ? <ErrorPanel error={rules.error} onRetry={() => void rules.refetch()} /> : <>
      <Card><CardHeader><CardTitle className='text-sm'>{lang === 'ar' ? 'أضف تحويلًا' : 'Add redirect'}</CardTitle></CardHeader>
        <CardContent className='grid gap-2 sm:grid-cols-4'>
          <Input aria-label='From' dir='ltr' placeholder='/old' value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input aria-label='To' dir='ltr' placeholder='/new' disabled={status === '410'} value={to} onChange={(e) => setTo(e.target.value)} />
          <Select value={status} onValueChange={setStatus}><SelectTrigger aria-label='Status'><SelectValue /></SelectTrigger><SelectContent>{['301', '302', '410'].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
          <Button disabled={!from || (status !== '410' && !to) || add.isPending} onClick={() => add.mutate()}>{lang === 'ar' ? 'حفظ' : 'Save'}</Button>
          {add.error ? <div className='sm:col-span-4'><ErrorPanel error={add.error} /></div> : null}
        </CardContent></Card>
      <Card><CardHeader><CardTitle className='text-sm'>{lang === 'ar' ? 'القواعد المحفوظة' : 'Saved rules'} ({rules.data?.counts.total ?? 0})</CardTitle></CardHeader>
        <CardContent>{remove.error ? <ErrorPanel error={remove.error} /> : null}
          <div data-testid='redirects-table' className='overflow-x-auto'>
            {rules.data?.rules.length ? <table className='w-full min-w-[460px] text-sm'><thead><tr><th className='text-start'>From</th><th className='text-start'>To</th><th className='text-start'>Status</th><th /></tr></thead><tbody>{rules.data.rules.map((r) => <tr key={r.line} className='border-t'><td dir='ltr' className='py-2'>{r.from}</td><td dir='ltr'>{r.status === 410 ? '—' : r.to}</td><td>{r.status}</td><td><Button variant='outline' size='sm' disabled={remove.isPending} onClick={() => remove.mutate(r.line)}>{lang === 'ar' ? 'حذف' : 'Delete'}</Button></td></tr>)}</tbody></table> : <p className='text-sm text-muted-foreground'>{lang === 'ar' ? 'لا توجد قواعد' : 'No rules yet'}</p>}
          </div>
          {rules.data?.problems.map((p, i) => <p key={i} className='text-xs text-status-warning'>{p.from}: {p.problem}</p>)}
        </CardContent></Card>
    </>}
  </div>
}
