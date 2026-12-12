import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, type ClaimQueueItem, type QueueQuery } from '../lib/api'
import { STATUS_LABELS } from '../lib/opsMeta'
import { ageLabel, formatINR, hoursSince } from '../lib/format'
import { FlagChip, Spinner, StatusBadge, inputClasses } from '../components/ui'

const ACTION_STATUSES = ['MANUAL_REVIEW', 'SENIOR_REVIEW', 'REJECT_RECOMMENDED', 'CUSTOMER_CONFIRMATION_PENDING']

export function Queue() {
  const [claims, setClaims] = useState<ClaimQueueItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [status, setStatus] = useState('')
  const [claimType, setClaimType] = useState('')
  const [flag, setFlag] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('status_updated_at')
  const [order, setOrder] = useState<'desc' | 'asc'>('desc')

  useEffect(() => {
    const query: QueueQuery = { status, claim_type: claimType, flag, q: search.trim() || undefined, sort, order }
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
  }, [status, claimType, flag, search, sort, order])

  const counts = useMemo(() => {
    const by = (s: string) => claims.filter((c) => c.status === s).length
    return {
      action: ACTION_STATUSES.reduce((sum, s) => sum + by(s), 0),
      docs: by('DOCS_PENDING'),
      closed: by('AUTO_CLOSED') + by('REJECTED') + by('WITHDRAWN'),
      good: by('FAST_TRACK_APPROVED') + by('APPROVED') + by('SETTLED'),
    }
  }, [claims])

  const chips = [
    { label: 'Needs action', value: counts.action, active: status === '' , onClick: () => setStatus('') },
    { label: 'Docs pending', value: counts.docs, active: status === 'DOCS_PENDING', onClick: () => setStatus(status === 'DOCS_PENDING' ? '' : 'DOCS_PENDING') },
    { label: 'Closed', value: counts.closed, active: false, onClick: () => {} },
    { label: 'Approved', value: counts.good, active: false, onClick: () => {} },
  ]

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Claims queue</h1>
          <p className="text-sm text-slate-500">Everything filed, newest activity first.</p>
        </div>
        <div className="flex gap-2">
          {chips.map((chip) => (
            <button
              key={chip.label}
              onClick={chip.onClick}
              className={`rounded-xl border px-3 py-2 text-left transition ${chip.active ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600' : 'border-slate-200 bg-white hover:border-slate-300'}`}
            >
              <span className="block text-lg leading-5 font-bold text-slate-900">{loading && claims.length === 0 ? '…' : chip.value}</span>
              <span className="text-[11px] font-medium text-slate-500">{chip.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 grid gap-2 sm:grid-cols-[repeat(4,1fr)_auto_auto]">
        <input className={inputClasses} placeholder="Search claim id, reg, holder…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={inputClasses} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <select className={inputClasses} value={claimType} onChange={(e) => setClaimType(e.target.value)}>
          <option value="">All types</option>
          <option value="accident">Accident</option>
          <option value="theft">Theft</option>
          <option value="flood">Flood</option>
          <option value="glass">Glass</option>
        </select>
        <select className={inputClasses} value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="status_updated_at">Sort: last activity</option>
          <option value="incident_date">Sort: incident date</option>
          <option value="claim_id">Sort: claim id</option>
          <option value="estimated_payable_inr">Sort: payout</option>
        </select>
        <button
          className="rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
          onClick={() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
          title="Toggle sort direction"
        >
          {order === 'desc' ? '↓ Desc' : '↑ Asc'}
        </button>
      </div>

      {error && <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

      {loading ? (
        <Spinner label="Loading the queue…" />
      ) : claims.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <p className="font-semibold text-slate-800">No claims match these filters</p>
          <p className="mt-1 text-sm text-slate-500">Try clearing the search or picking a different status.</p>
          <button
            className="mt-4 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            onClick={() => { setStatus(''); setClaimType(''); setFlag(''); setSearch('') }}
          >
            Clear all filters
          </button>
        </div>
      ) : (
        <div className="mt-4 hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500 uppercase tracking-wide">
                <th className="px-4 py-3 font-semibold">Claim</th>
                <th className="px-4 py-3 font-semibold">Customer / car</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">In status</th>
                <th className="px-4 py-3 font-semibold">Signals</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {claims.map((c) => {
                const hours = hoursSince(c.status_updated_at)
                const breach = (c.status === 'MANUAL_REVIEW' || c.status === 'SENIOR_REVIEW') && hours > 48
                const nearBreach = (c.status === 'MANUAL_REVIEW' || c.status === 'SENIOR_REVIEW') && hours > 24 && !breach
                return (
                  <tr key={c.claim_id} className="group transition hover:bg-sky-50/60">
                    <td className="px-4 py-3">
                      <Link to={`/claims/${c.claim_id}`} className="font-mono font-semibold text-sky-800 group-hover:underline">{c.claim_id}</Link>
                      <span className="block text-xs text-slate-400 capitalize">{c.claim_type} · {c.incident_date}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-800">{c.holder_first_name}</span>
                      <span className="block text-xs text-slate-400">{c.make_model} · {c.reg_no}</span>
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={c.status} /></td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${
                        breach ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20' : nearBreach ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20' : 'text-slate-500'
                      }`}>
                        {ageLabel(c.status_updated_at)}
                        {breach && ' · SLA'}
                      </span>
                      {c.status === 'DOCS_PENDING' && c.reminders_sent > 0 && (
                        <span className="block text-[11px] text-slate-400">{c.reminders_sent} reminder(s) sent</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {c.flags.map((f) => <FlagChip key={f} flag={f} />)}
                        {c.flags.length === 0 && <span className="text-xs text-slate-300">—</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-800">
                      {formatINR(c.approved_amount_inr ?? c.estimated_payable_inr)}
                      <span className="block text-[11px] font-normal text-slate-400">{c.garage_network ? 'cashless' : 'reimburse'}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && claims.length > 0 && (
        <div className="mt-4 space-y-2 md:hidden">
          {claims.map((c) => (
            <Link key={c.claim_id} to={`/claims/${c.claim_id}`} className="block rounded-2xl border border-slate-200 bg-white p-4 shadow-sm active:bg-sky-50">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">{c.claim_id}</span>
                <StatusBadge status={c.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600">{c.holder_first_name} · {c.make_model}</p>
              <div className="mt-2 flex items-center justify-between">
                <div className="flex flex-wrap gap-1">{c.flags.map((f) => <FlagChip key={f} flag={f} />)}</div>
                <span className="text-sm font-semibold text-slate-800">{formatINR(c.approved_amount_inr ?? c.estimated_payable_inr)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
