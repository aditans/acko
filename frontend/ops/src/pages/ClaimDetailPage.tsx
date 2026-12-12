import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type ClaimDetail } from '../lib/api'
import { DOC_LABELS, FLAG_META, REQUIRED_DOCS, SETTABLE_STATUSES, STATUS_LABELS, ageTone } from '../lib/opsMeta'
import { ageLabel, formatDateTime, formatINR, hoursSince } from '../lib/format'
import { ActorBadge, Banner, Card, FlagChip, Spinner, StatusBadge, inputClasses } from '../components/ui'

export function ClaimDetailPage() {
  const { claimId } = useParams()
  const [claim, setClaim] = useState<ClaimDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [newStatus, setNewStatus] = useState('')
  const [note, setNote] = useState('')
  const [acting, setActing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmReject, setConfirmReject] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)

  function load() {
    setLoading(true)
    api
      .claim(claimId ?? '')
      .then((c) => {
        setClaim(c)
        setError(null)
        setNewStatus(c.status)
      })
      .catch((e: ApiError) => setError(e.message))
      .finally(() => setLoading(false))
  }

  useEffect(load, [claimId])

  async function applyStatus() {
    if (!claim || !newStatus) return
    setActing(true)
    setActionError(null)
    try {
      const updated = await api.setStatus(claim.claim_id, newStatus, note.trim() || undefined)
      setClaim(updated)
      setNote('')
      setConfirmReject(false)
      setFlash(`Status set to ${STATUS_LABELS[newStatus] ?? newStatus}.`)
      window.setTimeout(() => setFlash(null), 4000)
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : 'Could not update the claim.')
    } finally {
      setActing(false)
    }
  }

  async function saveNote() {
    if (!claim || !note.trim()) return
    setActing(true)
    setActionError(null)
    try {
      const updated = await api.addNote(claim.claim_id, note.trim())
      setClaim(updated)
      setNote('')
      setFlash('Note added to the audit trail.')
      window.setTimeout(() => setFlash(null), 4000)
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : 'Could not add the note.')
    } finally {
      setActing(false)
    }
  }

  if (loading) return <Spinner label="Loading claim…" />
  if (error || !claim)
    return (
      <div className="space-y-4">
        <Banner tone="error">{error ?? 'Claim not found.'}</Banner>
        <Link to="/" className="text-sm font-medium text-sky-700 hover:underline">← Back to the queue</Link>
      </div>
    )

  const required = REQUIRED_DOCS[claim.claim_type] ?? []
  const missing = required.filter((doc) => !claim.documents.includes(doc))
  const gross = claim.estimate.reduce((sum, l) => sum + l.amount_inr, 0)
  const hours = hoursSince(claim.status_updated_at)
  const ageToneValue = ageTone(hours, claim.status)

  return (
    <div className="space-y-4">
      <Link to="/" className="text-sm text-slate-500 hover:text-slate-700">← Back to the queue</Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-mono text-2xl font-bold tracking-wide text-slate-900">{claim.claim_id}</h1>
            <StatusBadge status={claim.status} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {claim.holder_first_name} · {claim.make_model} ({claim.reg_no}) · {claim.claim_type} · incident {claim.incident_date}
          </p>
        </div>
        <span className={`rounded-xl px-3 py-2 text-sm font-semibold ${
          ageToneValue === 'breach' ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20' : ageToneValue === 'warn' ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20' : 'bg-slate-100 text-slate-600'
        }`}>
          In status {ageLabel(claim.status_updated_at)}{ageToneValue === 'breach' ? ' · SLA breached' : ''}
        </span>
      </div>

      {claim.flags.length > 0 && (
        <Card className="border-slate-300">
          <h3 className="text-xs font-bold tracking-wide text-slate-400 uppercase">Signals on this claim</h3>
          <div className="mt-2 space-y-1.5">
            {claim.flags.map((f) => (
              <div key={f} className="flex flex-wrap items-center gap-2">
                <FlagChip flag={f} />
                <span className="text-sm text-slate-600">{FLAG_META[f]?.explanation ?? ''}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <h3 className="font-semibold text-slate-900">What the customer reported</h3>
            <p className="mt-2 text-sm text-slate-700">{claim.description || '—'}</p>
            <p className="mt-1 text-xs text-slate-400">Reported {formatDateTime(claim.reported_at)}</p>
            <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
              <Declaration ok={claim.declarations.driver_had_valid_licence} label="Valid driving licence" badWhen="false = exclusion" />
              <Declaration ok={!claim.declarations.alcohol_involved} label="No alcohol or drugs" badWhen="true = exclusion" />
              <Declaration ok={!claim.declarations.commercial_use} label="Private use only" badWhen="false = exclusion" />
              <div className="rounded-xl bg-slate-50 px-3 py-2">
                <span className="block text-xs text-slate-400 uppercase">Cause</span>
                <span className={claim.declarations.cause === 'collision' ? 'text-slate-800' : 'font-semibold text-rose-700'}>
                  {claim.declarations.cause.replaceAll('_', ' ')}
                </span>
              </div>
            </div>
          </Card>

          <Card>
            <h3 className="font-semibold text-slate-900">Documents</h3>
            <div className="mt-3 space-y-1.5 text-sm">
              {required.map((doc) => {
                const has = claim.documents.includes(doc)
                return (
                  <div key={doc} className={`flex items-center justify-between rounded-xl px-3 py-2 ${has ? 'bg-emerald-50/60' : 'bg-slate-50'}`}>
                    <span className={has ? 'text-slate-800' : 'text-slate-500'}>{DOC_LABELS[doc] ?? doc}</span>
                    {has ? (
                      <span className="text-xs font-semibold text-emerald-700">✓ received</span>
                    ) : (
                      <span className="text-xs font-semibold text-amber-700">missing</span>
                    )}
                  </div>
                )
              })}
              {claim.documents.filter((d) => !required.includes(d)).map((doc) => (
                <div key={doc} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-slate-500">
                  <span>{DOC_LABELS[doc] ?? doc}</span>
                  <span className="text-xs text-slate-400">extra</span>
                </div>
              ))}
            </div>
            {missing.length > 0 && (
              <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                Waiting on: {missing.map((d) => DOC_LABELS[d] ?? d).join(', ')}
                {claim.status === 'DOCS_PENDING' && claim.reminders_sent > 0 ? ` · ${claim.reminders_sent} reminder(s) sent` : ''}
              </p>
            )}
          </Card>

          <Card>
            <h3 className="font-semibold text-slate-900">Repair estimate</h3>
            {claim.estimate.length > 0 ? (
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs text-slate-400 uppercase">
                    <th className="pb-1.5 font-semibold">Item</th>
                    <th className="pb-1.5 font-semibold">Part type</th>
                    <th className="pb-1.5 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {claim.estimate.map((line) => (
                    <tr key={line.id}>
                      <td className="py-1.5 text-slate-700">{line.item}</td>
                      <td className="py-1.5 text-slate-400">{line.part_type}</td>
                      <td className="py-1.5 text-right font-medium text-slate-800">{formatINR(line.amount_inr)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200">
                    <td className="pt-2 font-semibold text-slate-700" colSpan={2}>Gross estimate</td>
                    <td className="pt-2 text-right font-bold text-slate-900">{formatINR(gross)}</td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              <p className="mt-2 text-sm text-slate-400">No estimate lines on this claim.</p>
            )}
          </Card>

          <Card>
            <h3 className="font-semibold text-slate-900">Audit trail</h3>
            {claim.events.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">No manual actions recorded on this claim yet.</p>
            ) : (
              <ol className="mt-3 space-y-3">
                {claim.events.map((e) => (
                  <li key={e.id} className="flex gap-3 text-sm">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-300" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <ActorBadge actor={e.actor} />
                        <span className="text-xs text-slate-400">{formatDateTime(e.at)}</span>
                      </div>
                      <p className="mt-0.5 text-slate-700">{e.type.replaceAll('_', ' ').toLowerCase()}{e.detail ? ` — ${e.detail}` : ''}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card>
            <h3 className="font-semibold text-slate-900">Customer notifications</h3>
            {claim.notifications.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">Nothing sent to the customer yet.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {claim.notifications.map((n) => (
                  <li key={n.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                    <span className="font-medium text-slate-700">{n.template.replaceAll('_', ' ')} <span className="text-xs text-slate-400">→ {n.to_role}</span></span>
                    <span className="text-xs text-slate-400">{formatDateTime(n.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <h3 className="font-semibold text-slate-900">Act on this claim</h3>
            {flash && <div className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">{flash}</div>}
            <div className="mt-3 space-y-3">
              <label className="block">
                <span className="text-xs font-semibold text-slate-500 uppercase">Set status</span>
                <select className={`${inputClasses} mt-1`} value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
                  {SETTABLE_STATUSES.map((s) => (
                    <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-500 uppercase">Note (goes to the audit trail)</span>
                <textarea className={`${inputClasses} mt-1 min-h-20`} value={note} placeholder="Why this decision — future-you will thank present-you" onChange={(e) => setNote(e.target.value)} maxLength={2000} />
              </label>
              {newStatus === 'REJECTED' && claim.status !== 'REJECTED' && !confirmReject && (
                <Banner tone="error">
                  Confirming a rejection <strong>tells the customer</strong>. Make sure your note explains why.
                  <button className="mt-2 block w-full rounded-lg bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800" onClick={() => setConfirmReject(true)}>
                    I understand — arm the rejection
                  </button>
                </Banner>
              )}
              {actionError && <Banner tone="error">{actionError}</Banner>}
              <button
                className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                disabled={acting || (!confirmReject && newStatus === 'REJECTED' && claim.status !== 'REJECTED') || (newStatus === claim.status && !note.trim())}
                onClick={newStatus === claim.status && note.trim() ? saveNote : applyStatus}
              >
                {acting ? 'Saving…' : newStatus === claim.status ? 'Add note' : `Set to ${STATUS_LABELS[newStatus] ?? newStatus}`}
              </button>
              <p className="text-center text-[11px] text-slate-400">
                Every change is recorded with your name (ops), the time, and the note.
              </p>
            </div>
          </Card>

          {claim.policy && (
            <Card>
              <h3 className="font-semibold text-slate-900">Policy</h3>
              <dl className="mt-3 space-y-2 text-sm">
                <PolicyRow label="Policy no" value={claim.policy.policy_no} />
                <PolicyRow label="Period" value={`${claim.policy.start_date} → ${claim.policy.end_date}`} />
                <PolicyRow label="IDV" value={formatINR(claim.policy.idv_inr)} />
                <PolicyRow label="Zero-dep" value={claim.policy.zero_dep_addon ? 'Yes' : 'No'} />
                <PolicyRow label="NCB" value={`${claim.policy.ncb_percent}% of ${formatINR(claim.policy.base_od_premium_inr)}`} />
                <PolicyRow label="Deductible" value={formatINR(1000)} />
              </dl>
              <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Garage: {claim.garage.name} ({claim.garage.city}) · {claim.garage.network ? 'in network — cashless' : 'out of network — reimbursement'}
              </p>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

function Declaration({ ok, label, badWhen }: { ok: boolean; label: string; badWhen: string }) {
  return (
    <div className={`rounded-xl px-3 py-2 ${ok ? 'bg-emerald-50/60' : 'bg-rose-50 ring-1 ring-inset ring-rose-200'}`}>
      <span className={`block text-xs uppercase ${ok ? 'text-slate-400' : 'text-rose-500'}`}>{ok ? '✓' : '✕'} {label}</span>
      {!ok && <span className="text-xs font-semibold text-rose-700">{badWhen.replace(/[ab]+ = /, '')}</span>}
    </div>
  )
}

function PolicyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-800">{value}</dd>
    </div>
  )
}
