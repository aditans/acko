import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RotateCcw, Search } from 'lucide-react'
import { api, ApiError, type ClaimQueueItem, type QueueQuery } from '../lib/api'
import { STATUS_LABELS } from '../lib/opsMeta'
import { ageLabel, formatINR, hoursSince } from '../lib/format'
import { FlagChip, StatusBadge } from '../components/claims-ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

interface Summary {
  needs_action: number
  docs_pending: number
  closed: number
  approved: number
  total: number
}

/** Stat chips: each is a real filter over the whole queue. Counts come from their own endpoint,
 *  so they never move just because the table below is filtered. */
const CHIPS: { key: keyof Summary; label: string; statusFilter: string }[] = [
  { key: 'needs_action', label: 'Needs action', statusFilter: 'MANUAL_REVIEW,SENIOR_REVIEW,REJECT_RECOMMENDED,CUSTOMER_CONFIRMATION_PENDING' },
  { key: 'docs_pending', label: 'Docs pending', statusFilter: 'DOCS_PENDING' },
  { key: 'closed', label: 'Closed', statusFilter: 'REJECTED,AUTO_CLOSED,WITHDRAWN' },
  { key: 'approved', label: 'Approved', statusFilter: 'FAST_TRACK_APPROVED,APPROVED,SETTLED' },
]

export function Queue() {
  const navigate = useNavigate()
  const [claims, setClaims] = useState<ClaimQueueItem[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [status, setStatus] = useState('')
  const [claimType, setClaimType] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('status_updated_at')
  const [order, setOrder] = useState<'desc' | 'asc'>('desc')

  const loadSummary = useCallback(() => {
    api.summary().then(setSummary).catch(() => {})
  }, [])

  useEffect(loadSummary, [loadSummary])

  useEffect(() => {
    const query: QueueQuery = { status, claim_type: claimType, q: search.trim() || undefined, sort, order }
    const timer = window.setTimeout(() => {
      setLoading(true)
      api
        .queue(query)
        .then((res) => {
          setClaims(res.claims)
          setError(null)
        })
        .catch((e: ApiError) => setError(e.message))
        .finally(() => setLoading(false))
    }, search ? 250 : 0)
    return () => window.clearTimeout(timer)
  }, [status, claimType, search, sort, order])

  function toggleStatus(filter: string) {
    setStatus((current) => (current === filter ? '' : filter))
  }

  const filtersActive = status || claimType || search.trim()

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Claims queue</h1>
          <p className="text-sm text-muted-foreground">
            {summary ? `${summary.total} claims on file` : 'Everything filed, newest activity first.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {CHIPS.map((chip) => {
            const active = status === chip.statusFilter
            return (
              <button
                key={chip.key}
                onClick={() => toggleStatus(chip.statusFilter)}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  active ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600' : 'border-border bg-card hover:border-slate-300'
                }`}
              >
                <span className="block text-lg leading-5 font-bold tabular-nums text-slate-900">
                  {summary ? summary[chip.key] : '…'}
                </span>
                <span className="text-[11px] font-medium text-muted-foreground">{chip.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="mt-5 grid gap-2 sm:grid-cols-[1fr_190px_170px_190px_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search claim id, reg, holder…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select
          className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <select
          className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50"
          value={claimType}
          onChange={(e) => setClaimType(e.target.value)}
        >
          <option value="">All types</option>
          <option value="accident">Accident</option>
          <option value="theft">Theft</option>
          <option value="flood">Flood</option>
          <option value="glass">Glass</option>
        </select>
        <select
          className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="status_updated_at">Sort: last activity</option>
          <option value="incident_date">Sort: incident date</option>
          <option value="claim_id">Sort: claim id</option>
          <option value="estimated_payable_inr">Sort: payout</option>
        </select>
        <Button variant="outline" onClick={() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))} title="Toggle sort direction">
          {order === 'desc' ? '↓' : '↑'}
        </Button>
      </div>

      {filtersActive && (
        <div className="mt-3 flex items-center gap-2">
          <Badge variant="secondary">Filters active</Badge>
          <button
            className="text-xs font-medium text-sky-700 hover:underline"
            onClick={() => { setStatus(''); setClaimType(''); setSearch('') }}
          >
            Clear all
          </button>
        </div>
      )}

      {error && <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

      {loading ? (
        <div className="py-14 text-center text-sm text-muted-foreground">Loading the queue…</div>
      ) : claims.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <p className="font-semibold text-slate-800">No claims match these filters</p>
          <p className="mt-1 text-sm text-muted-foreground">Try clearing the search or picking a different status.</p>
          <Button className="mt-4" variant="outline" onClick={() => { setStatus(''); setClaimType(''); setSearch('') }}>
            <RotateCcw data-slot="icon" /> Clear all filters
          </Button>
        </div>
      ) : (
        <div className="mt-4 hidden overflow-hidden rounded-2xl border border-border bg-card shadow-sm md:block">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/60 hover:bg-slate-50/60">
                <TableHead>Claim</TableHead>
                <TableHead>Customer / car</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>In status</TableHead>
                <TableHead>Signals</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {claims.map((c) => {
                const hours = hoursSince(c.status_updated_at)
                const reviewing = c.status === 'MANUAL_REVIEW' || c.status === 'SENIOR_REVIEW'
                const breach = reviewing && hours > 48
                const nearBreach = reviewing && hours > 24 && !breach
                return (
                  <TableRow
                    key={c.claim_id}
                    tabIndex={0}
                    onClick={() => navigate(`/claims/${c.claim_id}`)}
                    onKeyDown={(e) => e.key === 'Enter' && navigate(`/claims/${c.claim_id}`)}
                    className="cursor-pointer"
                  >
                    <TableCell>
                      <span className="font-mono font-semibold text-sky-800">{c.claim_id}</span>
                      <span className="block text-xs text-muted-foreground capitalize">{c.claim_type} · {c.incident_date}</span>
                    </TableCell>
                    <TableCell>
                      <span className="font-medium text-slate-800">{c.holder_first_name}</span>
                      <span className="block text-xs text-muted-foreground">{c.make_model} · {c.reg_no}</span>
                    </TableCell>
                    <TableCell><StatusBadge status={c.status} /></TableCell>
                    <TableCell>
                      {breach || nearBreach ? (
                        <Badge variant={breach ? 'destructive' : 'warning'} className="rounded-md">
                          {ageLabel(c.status_updated_at)}{breach && ' · SLA'}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">{ageLabel(c.status_updated_at)}</span>
                      )}
                      {c.status === 'DOCS_PENDING' && c.reminders_sent > 0 && (
                        <span className="block text-[11px] text-muted-foreground">{c.reminders_sent} reminder(s) sent</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {c.flags.map((f) => <FlagChip key={f} flag={f} />)}
                        {c.flags.length === 0 && <span className="text-xs text-slate-300">—</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-semibold text-slate-800">
                      {formatINR(c.approved_amount_inr ?? c.estimated_payable_inr)}
                      <span className="block text-[11px] font-normal text-muted-foreground">{c.garage_network ? 'cashless' : 'reimburse'}</span>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {!loading && claims.length > 0 && (
        <div className="mt-4 space-y-2 md:hidden">
          {claims.map((c) => (
            <button
              key={c.claim_id}
              onClick={() => navigate(`/claims/${c.claim_id}`)}
              className="block w-full rounded-2xl border border-border bg-card p-4 text-left shadow-sm active:bg-sky-50"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">{c.claim_id}</span>
                <StatusBadge status={c.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600">{c.holder_first_name} · {c.make_model}</p>
              <div className="mt-2 flex items-center justify-between">
                <div className="flex flex-wrap gap-1">{c.flags.map((f) => <FlagChip key={f} flag={f} />)}</div>
                <span className="text-sm font-semibold text-slate-800">{formatINR(c.approved_amount_inr ?? c.estimated_payable_inr)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
