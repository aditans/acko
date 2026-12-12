import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type ClaimDetail } from '../lib/api'
import { CLAIM_TYPE_META, DOC_LABELS, REQUIRED_DOCS } from '../lib/claimMeta'
import { formatINR, formatDate, formatDateTime } from '../lib/format'
import { Banner, Card, Spinner, StatusBadge } from '../components/ui'
import { Timeline } from '../components/Timeline'

export function TrackDetail() {
  const { claimId } = useParams()
  const [claim, setClaim] = useState<ClaimDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deciding, setDeciding] = useState(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)
  const [sendingDoc, setSendingDoc] = useState<string | null>(null)
  const [docError, setDocError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    api
      .getClaim(claimId ?? '')
      .then((c) => alive && setClaim(c))
      .catch((e: ApiError) => alive && setError(e.status === 404 ? `We could not find a claim with number “${claimId}”. Check the number and try again.` : e.message))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [claimId])

  /** R6 follow-through: the customer's own call on a No-Claim Bonus advisory.
   *  The response is the refreshed claim, so the whole page re-renders. */
  async function decideNcb(decision: 'CONTINUE' | 'DECLINED') {
    if (!claim) return
    setDeciding(true)
    setDecisionError(null)
    try {
      const updated = await api.ncbDecision(claim.claim_id, decision)
      setClaim(updated)
    } catch (e) {
      setDecisionError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setDeciding(false)
    }
  }

  /** R3 follow-through: the customer confirms they've provided a missing document.
   *  The server records it and re-runs triage; the refreshed claim re-renders the page —
   *  the last missing document is what moves the claim out of DOCS_PENDING. */
  async function sendDocument(doc: string) {
    if (!claim) return
    setSendingDoc(doc)
    setDocError(null)
    try {
      const updated = await api.submitDocuments(claim.claim_id, [doc])
      setClaim(updated)
    } catch (e) {
      setDocError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setSendingDoc(null)
    }
  }

  if (loading) return <Spinner label="Fetching your claim…" />
  if (error)
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Banner tone="error">{error}</Banner>
        <Link to="/track" className="block text-center text-sm font-medium text-sky-700 hover:underline">
          ← Try another claim number
        </Link>
      </div>
    )
  if (!claim) return null

  const info = statusCopy(claim.status)
  const stillNeeded = REQUIRED_DOCS[claim.claim_type]?.filter((d) => !claim.documents.includes(d)) ?? []

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <Link to="/track" className="text-sm text-slate-500 hover:text-slate-700">
          ← All claims
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-mono text-2xl font-bold tracking-wide text-slate-900">{claim.claim_id}</h2>
            <p className="text-sm text-slate-500">
              {CLAIM_TYPE_META[claim.claim_type]?.label ?? claim.claim_type} · incident on {formatDate(claim.incident_date)}
            </p>
          </div>
          <StatusBadge status={claim.status} />
        </div>
      </div>

      <Card className={info.tone === 'good' ? 'border-emerald-200' : info.tone === 'warn' ? 'border-amber-200' : ''}>
        <h3 className="text-lg font-bold text-slate-900">{info.headline}</h3>
        <p className="mt-1 text-sm text-slate-600">{info.body}</p>
        {info.next && <p className="mt-3 rounded-xl bg-slate-50 px-4 py-2.5 text-sm text-slate-600">What happens next: {info.next}</p>}
      </Card>

      {claim.status === 'CUSTOMER_CONFIRMATION_PENDING' && !claim.ncb_decision && claim.policy && (
        <Card className="border-amber-200 bg-amber-50/50">
          <h3 className="font-semibold text-slate-900">Your choice</h3>
          <div className="mt-3 grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-100">
              <p className="text-xs text-slate-500">This claim would pay</p>
              <p className="text-xl font-bold text-slate-900">{formatINR(claim.estimated_payable_inr)}</p>
            </div>
            <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-100">
              <p className="text-xs text-slate-500">Your No-Claim Bonus is worth</p>
              <p className="text-xl font-bold text-emerald-700">
                {formatINR(Math.round((claim.policy.ncb_percent / 100) * claim.policy.base_od_premium_inr))}
              </p>
            </div>
          </div>
          <p className="mt-3 text-sm text-slate-600">
            If this claim is paid, the No-Claim Bonus resets at renewal — and here it is worth more than the claim. Withdrawing
            keeps the bonus; continuing moves the claim forward as usual. Either way, nothing else changes today.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <button
              onClick={() => decideNcb('CONTINUE')}
              disabled={deciding}
              className="flex-1 rounded-xl bg-sky-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:opacity-50"
            >
              {deciding ? 'Recording…' : 'Continue with the claim'}
            </button>
            <button
              onClick={() => decideNcb('DECLINED')}
              disabled={deciding}
              className="flex-1 rounded-xl border border-emerald-600 bg-white px-5 py-3 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
            >
              Withdraw and keep my NCB
            </button>
          </div>
          {decisionError && (
            <div className="mt-3">
              <Banner tone="error">{decisionError}</Banner>
            </div>
          )}
        </Card>
      )}

      {['MANUAL_REVIEW', 'SENIOR_REVIEW', 'DOCS_PENDING', 'CUSTOMER_CONFIRMATION_PENDING'].includes(claim.status) &&
        (claim.estimated_payable_inr ?? 0) > 0 && (
          <Card>
            <p className="text-sm text-slate-500">Estimated payout</p>
            <p className="text-3xl font-bold text-slate-900">{formatINR(claim.estimated_payable_inr)}</p>
            <p className="mt-1 text-xs text-slate-400">
              After depreciation and your ₹1,000 deductible{claim.status === 'DOCS_PENDING' ? ', based on the estimate you filed' : ''}.
              The claims officer confirms the final amount before payment.
            </p>
          </Card>
        )}

      {stillNeeded.length > 0 && claim.status === 'DOCS_PENDING' && (
        <Card className="border-amber-200 bg-amber-50/50">
          <h3 className="font-semibold text-slate-900">Still needed from you</h3>
          <ul className="mt-2 space-y-2 text-sm text-slate-700">
            {stillNeeded.map((doc) => (
              <li key={doc} className="flex items-center justify-between gap-3">
                <span>• {DOC_LABELS[doc] ?? doc}</span>
                <button
                  onClick={() => sendDocument(doc)}
                  disabled={sendingDoc !== null}
                  className="shrink-0 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-800 disabled:opacity-50"
                >
                  {sendingDoc === doc ? 'Recording…' : "I've sent this"}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">
            Sent the document to your garage or our team? Tap to confirm — the moment every document is in, your claim moves
            forward on its own.
          </p>
          {docError && (
            <div className="mt-3">
              <Banner tone="error">{docError}</Banner>
            </div>
          )}
        </Card>
      )}

      {(claim.status === 'FAST_TRACK_APPROVED' || claim.status === 'APPROVED' || claim.status === 'SETTLED') && (
        <Card className="border-emerald-200">
          <p className="text-sm text-slate-500">{claim.status === 'SETTLED' ? 'Settled amount' : 'Approved amount'}</p>
          <p className="text-3xl font-bold text-emerald-700">{formatINR(claim.approved_amount_inr ?? claim.estimated_payable_inr)}</p>
          {claim.policy && (
            <p className="mt-1 text-xs text-slate-400">
              Paid to your network garage ({claim.garage.name}) — cashless, less your ₹1,000 deductible where applicable.
            </p>
          )}
        </Card>
      )}

      <Card>
        <h3 className="font-semibold text-slate-900">Claim timeline</h3>
        <div className="mt-4">
          <Timeline claim={claim} />
        </div>
      </Card>

      <Card>
        <h3 className="font-semibold text-slate-900">Claim details</h3>
        <div className="mt-3 space-y-3 text-sm">
          <DetailRow label="Car" value={`${claim.make_model} · ${claim.reg_no}`} />
          <DetailRow label="Policy" value={`${claim.policy?.policy_no ?? claim.policy_no} (holder: ${claim.holder_first_name})`} />
          <DetailRow label="Garage" value={`${claim.garage.name}, ${claim.garage.city} · ${claim.garage.network ? 'cashless' : 'pay & reimburse'}`} />
          {claim.description && <DetailRow label="What happened" value={claim.description} />}
          <div>
            <p className="text-xs font-medium text-slate-400 uppercase">Documents submitted</p>
            {claim.documents.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {claim.documents.map((doc) => (
                  <span key={doc} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                    {DOC_LABELS[doc] ?? doc}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-slate-500">None yet</p>
            )}
          </div>
          {claim.estimate.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-400 uppercase">Repair estimate</p>
              <table className="mt-1.5 w-full text-sm">
                <tbody className="divide-y divide-slate-100">
                  {claim.estimate.map((line) => (
                    <tr key={line.id}>
                      <td className="py-1.5 text-slate-700">{line.item}</td>
                      <td className="py-1.5 text-right text-slate-400">{line.part_type}</td>
                      <td className="py-1.5 text-right font-medium text-slate-800">{formatINR(line.amount_inr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      {claim.notifications.some((n) => n.to_role === 'customer') && (
        <Card>
          <h3 className="font-semibold text-slate-900">Updates we sent you</h3>
          <ul className="mt-3 space-y-2 text-sm">
            {claim.notifications
              .filter((n) => n.to_role === 'customer') // SLA_BREACH rows are addressed to the ops lead, not the customer (decision #50)
              .map((n) => {
                // The rejection-confirmed message can carry its why: the approved claim this one duplicates (decision #55).
                let duplicateOf: string | undefined
                if (n.template === 'REJECTED') {
                  try {
                    duplicateOf = (JSON.parse(n.payload) as { duplicate_of?: string }).duplicate_of
                  } catch {
                    duplicateOf = undefined
                  }
                }
                return (
                  <li key={n.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5">
                    <span className="font-medium text-slate-700">
                      {templateCopy(n.template)}
                      {duplicateOf && (
                        <span className="block text-xs font-normal text-slate-500">
                          Same incident as your approved claim {duplicateOf} — that claim covers it.
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-slate-400">{formatDateTime(n.created_at)}</span>
                  </li>
                )
              })}
          </ul>
        </Card>
      )}
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:justify-between sm:gap-6">
      <span className="text-xs font-medium text-slate-400 uppercase sm:w-40 shrink-0">{label}</span>
      <span className="text-slate-700">{value}</span>
    </div>
  )
}

function statusCopy(status: string): { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; headline: string; body: string; next: string } {
  const map: Record<string, { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; headline: string; body: string; next: string }> = {
    MANUAL_REVIEW: { tone: 'info', headline: 'Your claim is being reviewed', body: 'A claims officer is going through your claim right now. You do not need to do anything.', next: 'This page updates the moment there is a decision.' },
    SENIOR_REVIEW: { tone: 'info', headline: 'A senior specialist is checking your claim', body: 'High-value or special cases get an extra pair of eyes. This is normal.', next: 'We will update the status here once the review is done.' },
    DOCS_PENDING: { tone: 'warn', headline: 'We need a few documents from you', body: 'Your claim is on hold until the missing documents listed below reach us.', next: 'Share them with your claims officer — this page updates instantly.' },
    CUSTOMER_CONFIRMATION_PENDING: { tone: 'warn', headline: 'Decide whether claiming is worth it', body: 'This claim pays less than the No-Claim Bonus you would lose at renewal. Our team will walk you through both options.', next: 'Nothing is approved or rejected until you decide.' },
    FAST_TRACK_APPROVED: { tone: 'good', headline: 'Good news — your claim is approved', body: 'Your claim cleared our automatic checks.', next: 'Repairs at your network garage are cashless.' },
    APPROVED: { tone: 'good', headline: 'Your claim is approved', body: 'The approved amount is shown below.', next: 'Repairs at your network garage are cashless.' },
    SETTLED: { tone: 'good', headline: 'Your claim is settled', body: 'The payment has been processed. This claim is complete.', next: 'No further action is needed.' },
    REJECT_RECOMMENDED: { tone: 'neutral', headline: 'Final checks in progress', body: 'A senior team member is personally reviewing this claim before any decision is communicated.', next: 'We will contact you directly once the review is complete.' },
    REJECTED: { tone: 'bad', headline: 'This claim cannot be paid', body: 'Our team confirmed this claim is not payable under your policy terms. You were notified with the reason.', next: 'If you believe this is a mistake, contact support with your claim number.' },
    AUTO_CLOSED: { tone: 'neutral', headline: 'This claim was closed automatically', body: 'We did not receive the required documents in time.', next: 'Our team can reopen it if you still have the documents.' },
    WITHDRAWN: { tone: 'neutral', headline: 'You chose not to continue this claim', body: 'The claim was withdrawn and your No-Claim Bonus stays intact.', next: 'You can file a new claim any time.' },
  }
  return map[status] ?? { tone: 'neutral', headline: 'Claim update', body: 'Our team is looking at your claim.', next: '' }
}

function templateCopy(template: string): string {
  const map: Record<string, string> = {
    ACK: 'Claim received — acknowledgement',
    DOCS_MISSING: 'Documents needed reminder',
    APPROVED: 'Claim approved',
    NCB_ADVISORY: 'No-Claim Bonus advisory',
    REJECTED: 'Claim rejection confirmed',
    REMINDER: 'Document reminder',
    AUTO_CLOSED: 'Claim auto-closed notice',
  }
  return map[template] ?? template
}
