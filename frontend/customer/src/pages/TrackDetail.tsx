import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, claimFileUrl, type ClaimDetail, type ClaimFile } from '../lib/api'
import { CLAIM_TYPE_META, DOC_LABELS, REQUIRED_DOCS } from '../lib/claimMeta'
import { formatINR, formatDate, formatDateTime } from '../lib/format'
import { Banner, Card, inputClasses, Spinner, StatusBadge } from '../components/ui'
import { PickedFilePreview } from '../components/PickedFilePreview'
import { Timeline } from '../components/Timeline'

export function TrackDetail() {
  const { claimId } = useParams()
  const [claim, setClaim] = useState<ClaimDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deciding, setDeciding] = useState(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)
  const [pickedFiles, setPickedFiles] = useState<Record<string, File[]>>({})
  const [sendingDoc, setSendingDoc] = useState<string | null>(null)
  const [docError, setDocError] = useState<string | null>(null)
  /** The document currently selected in the "add files while under review" picker. */
  const [activeDoc, setActiveDoc] = useState('')
  /** Hidden file inputs, keyed by the document they belong to — the 📷 buttons click these. */
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({})
  const reviewInputRef = useRef<HTMLInputElement | null>(null)
  const [decidingEstimate, setDecidingEstimate] = useState(false)
  const [estimateError, setEstimateError] = useState<string | null>(null)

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

  /** R3 follow-through, now with real files: the customer uploads photos/PDFs for a
   *  missing document. The upload lands as PENDING — our ops team verifies it on
   *  their dashboard, and their confirmation is what moves the claim forward. */
  async function sendFiles(doc: string) {
    if (!claim) return
    const files = pickedFiles[doc] ?? []
    if (files.length === 0) return
    setSendingDoc(doc)
    setDocError(null)
    try {
      const res = await api.uploadClaimFiles(claim.claim_id, doc, files)
      setClaim(res.claim)
      setPickedFiles((prev) => ({ ...prev, [doc]: [] }))
    } catch (e) {
      setDocError(e instanceof ApiError ? e.message : 'Could not send the files. Please try again.')
    } finally {
      setSendingDoc(null)
    }
  }

  function pickFiles(doc: string, chosen: FileList | null) {
    if (!chosen?.length) return
    // Copy the FileList NOW: it is a live view of the input, and the caller clears
    // the input right after this call — reading it inside the state updater would
    // see an already-emptied list and silently drop every chosen file.
    const incoming = Array.from(chosen)
    setPickedFiles((prev) => ({ ...prev, [doc]: [...(prev[doc] ?? []), ...incoming].slice(0, 4) }))
  }

  /** The customer's call on the garage-updated estimate: going ahead replaces the
   *  claim's estimate and payable; falling back keeps everything as filed. */
  async function decideEstimate(decision: 'ACCEPTED' | 'DECLINED') {
    if (!claim) return
    setDecidingEstimate(true)
    setEstimateError(null)
    try {
      const updated = await api.decideEstimateOffer(claim.claim_id, decision)
      setClaim(updated)
    } catch (e) {
      setEstimateError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setDecidingEstimate(false)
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
  const filesFor = (doc: string): ClaimFile[] => claim.files.filter((f) => f.doc_type === doc)
  /** A document still wants files until one upload is pending verification or
   *  confirmed — a rejected upload means it wants them again. Once every
   *  document has a file in flight or verified, we stop asking altogether. */
  const docsNeedingFiles = (REQUIRED_DOCS[claim.claim_type] ?? []).filter((doc) => {
    const files = filesFor(doc)
    return !files.some((f) => f.status === 'PENDING' || f.status === 'CONFIRMED')
  })
  const needsMoreFiles = docsNeedingFiles.length > 0
  /** The dropdown's selection is only valid while that doc still wants files. */
  const selectDoc = docsNeedingFiles.includes(activeDoc) ? activeDoc : ''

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

      {claim.estimate_offer?.status === 'PENDING' && (
        <Card className="border-sky-200 bg-sky-50/50">
          <h3 className="font-semibold text-slate-900">Updated repair estimate — your call</h3>
          <p className="mt-1 text-sm text-slate-600">
            Our garage partner inspected the damage and assessed the repair at a different total than the estimate you filed. Review
            both and choose how to proceed.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-100">
              <p className="text-xs text-slate-500">Your filed estimate</p>
              <p className="text-xl font-bold text-slate-900">{formatINR(claim.estimate_offer.customer_total_inr)}</p>
            </div>
            <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-100">
              <p className="text-xs text-slate-500">Garage&apos;s assessed estimate</p>
              <p className="text-xl font-bold text-slate-900">{formatINR(claim.estimate_offer.proposed_total_inr)}</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-slate-600">
            If you go ahead, your estimated payout becomes{' '}
            <strong className="text-slate-900">{formatINR(claim.estimate_offer.proposed_payable_inr)}</strong> and the claim carries
            the garage&apos;s estimate. Falling back keeps your original estimate exactly as filed — the claims officer then settles
            the final value during review.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <button
              onClick={() => decideEstimate('ACCEPTED')}
              disabled={decidingEstimate}
              className="flex-1 rounded-xl bg-sky-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:opacity-50"
            >
              {decidingEstimate ? 'Recording…' : 'Go ahead with the updated estimate'}
            </button>
            <button
              onClick={() => decideEstimate('DECLINED')}
              disabled={decidingEstimate}
              className="flex-1 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Fall back to my original estimate
            </button>
          </div>
          {estimateError && (
            <div className="mt-3">
              <Banner tone="error">{estimateError}</Banner>
            </div>
          )}
        </Card>
      )}

      {claim.estimate_offer && claim.estimate_offer.status !== 'PENDING' && (
        <Card className={claim.estimate_offer.status === 'ACCEPTED' ? 'border-emerald-200' : ''}>
          <h3 className="font-semibold text-slate-900">
            {claim.estimate_offer.status === 'ACCEPTED' ? 'You accepted the updated estimate' : 'You kept your original estimate'}
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            {claim.estimate_offer.status === 'ACCEPTED'
              ? `Your claim now carries the garage's assessed repair estimate of ${formatINR(claim.estimate_offer.proposed_total_inr)}, with an estimated payout of ${formatINR(claim.estimate_offer.proposed_payable_inr)}.`
              : 'The repair estimate you filed stays on the claim — the claims officer confirms the final value during review.'}
          </p>
        </Card>
      )}

      {['MANUAL_REVIEW', 'SENIOR_REVIEW'].includes(claim.status) && needsMoreFiles && (
        <Card>
          <h3 className="font-semibold text-slate-900">Add photos or documents</h3>
          <p className="mt-1 text-sm text-slate-500">
            While your claim is under review you can attach photos or PDFs of your documents — they go straight to your claims
            officer&apos;s dashboard. Anything already sent and verified drops off the list.
          </p>
          <div className="mt-3 space-y-2.5">
            <select
              className={inputClasses}
              value={selectDoc}
              onChange={(e) => setActiveDoc(e.target.value)}
              aria-label="Which document are you sending?"
            >
              <option value="">Which document are you sending?</option>
              {docsNeedingFiles.map((doc) => (
                <option key={doc} value={doc}>
                  {DOC_LABELS[doc] ?? doc}
                </option>
              ))}
            </select>
            {selectDoc && (
              <div>
                <input
                  ref={reviewInputRef}
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    pickFiles(selectDoc, e.target.files)
                    e.target.value = ''
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => reviewInputRef.current?.click()}
                    className="cursor-pointer rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-sky-400 hover:text-sky-700"
                  >
                    📷 Choose photo / file
                  </button>
                  <button
                    onClick={() => sendFiles(selectDoc)}
                    disabled={(pickedFiles[selectDoc]?.length ?? 0) === 0 || sendingDoc !== null}
                    className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                  >
                    {sendingDoc === selectDoc ? 'Sending…' : 'Send files'}
                  </button>
                  {(pickedFiles[selectDoc]?.length ?? 0) > 0 && (
                    <span className="text-xs text-slate-500">{pickedFiles[selectDoc].length} file(s) ready</span>
                  )}
                </div>
                {(pickedFiles[selectDoc]?.length ?? 0) > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {pickedFiles[selectDoc].map((file, index) => (
                      <PickedFilePreview
                        key={`${file.name}-${index}`}
                        file={file}
                        onRemove={() => setPickedFiles((prev) => ({ ...prev, [selectDoc]: (prev[selectDoc] ?? []).filter((_, i) => i !== index) }))}
                      />
                    ))}
                  </ul>
                )}
              </div>
            )}
            {claim.files.length > 0 && (
              <div className="pt-1">
                <p className="text-xs font-medium text-slate-400 uppercase">Files you sent so far</p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {claim.files.map((file) => (
                    <FileThumb key={file.id} file={file} claimId={claim.claim_id} />
                  ))}
                </ul>
              </div>
            )}
            {docError && <Banner tone="error">{docError}</Banner>}
          </div>
        </Card>
      )}

      {stillNeeded.length > 0 && claim.status === 'DOCS_PENDING' && (
        <Card className="border-amber-200 bg-amber-50/50">
          <h3 className="font-semibold text-slate-900">Still needed from you</h3>
          <ul className="mt-3 space-y-3">
            {stillNeeded.map((doc) => {
              const files = filesFor(doc)
              const awaiting = files.some((f) => f.status === 'PENDING')
              const rejected = files.some((f) => f.status === 'REJECTED')
              const picked = pickedFiles[doc] ?? []
              return (
                <li key={doc} className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-800">{DOC_LABELS[doc] ?? doc}</span>
                    {awaiting && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                        Awaiting confirmation from our team
                      </span>
                    )}
                  </div>
                  {rejected && !awaiting && (
                    <p className="mt-1 text-xs font-medium text-rose-600">We couldn&apos;t verify your last upload — please send it again.</p>
                  )}
                  {files.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {files.map((file) => (
                        <FileThumb key={file.id} file={file} claimId={claim.claim_id} />
                      ))}
                    </ul>
                  )}
                  {!awaiting && (
                    <div className="mt-2.5">
                      <input
                        ref={(el) => {
                          fileInputs.current[doc] = el
                        }}
                        type="file"
                        multiple
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          pickFiles(doc, e.target.files)
                          e.target.value = ''
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputs.current[doc]?.click()}
                          className="cursor-pointer rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-sky-400 hover:text-sky-700"
                        >
                          📷 {files.length > 0 ? 'Choose files to re-send' : 'Choose photo / file'}
                        </button>
                        <button
                          onClick={() => sendFiles(doc)}
                          disabled={picked.length === 0 || sendingDoc !== null}
                          className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                        >
                          {sendingDoc === doc ? 'Sending…' : 'Send files'}
                        </button>
                        {picked.length > 0 && <span className="text-xs text-slate-500">{picked.length} file(s) ready</span>}
                      </div>
                      {picked.length > 0 && (
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {picked.map((file, index) => (
                            <PickedFilePreview
                              key={`${file.name}-${index}`}
                              file={file}
                              onRemove={() => setPickedFiles((prev) => ({ ...prev, [doc]: (prev[doc] ?? []).filter((_, i) => i !== index) }))}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="mt-3 text-xs text-slate-500">
            Attach a photo or PDF of each document — our team checks every upload and confirms it. The moment all documents are
            confirmed, your claim moves forward on its own.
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
          {claim.files.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-400 uppercase">Files you sent</p>
              <ul className="mt-2 flex flex-wrap gap-3">
                {claim.files.map((file) => (
                  <FileThumb key={file.id} file={file} claimId={claim.claim_id} />
                ))}
              </ul>
            </div>
          )}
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

function FileStatusChip({ status }: { status: ClaimFile['status'] }) {
  if (status === 'PENDING')
    return (
      <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20">
        In review
      </span>
    )
  if (status === 'CONFIRMED')
    return (
      <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
        Confirmed ✓
      </span>
    )
  return (
    <span className="shrink-0 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-600/20">
      Rejected
    </span>
  )
}

/** A customer's uploaded file as a thumbnail: the actual image when it is one, a
 *  document tile otherwise — with its verification status right under it. Clicking
 *  opens the full-size file. */
function FileThumb({ file, claimId }: { file: ClaimFile; claimId: string }) {
  const src = claimFileUrl(claimId, file.id)
  const isImage = file.mime_type.startsWith('image/')
  return (
    <li className="w-28">
      <a href={src} target="_blank" rel="noreferrer" title={`Open ${file.file_name}`} className="block">
        {isImage ? (
          <img
            src={src}
            alt={`${DOC_LABELS[file.doc_type] ?? file.doc_type} — ${file.file_name}`}
            loading="lazy"
            className="h-24 w-28 rounded-lg border border-slate-200 bg-slate-50 object-cover"
          />
        ) : (
          <div className="flex h-24 w-28 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-2 text-center text-[11px] text-slate-500">
            📄 {file.mime_type === 'application/pdf' ? 'PDF' : 'File'}
          </div>
        )}
      </a>
      <div className="mt-1">
        <FileStatusChip status={file.status} />
      </div>
      <p className="mt-0.5 w-28 truncate text-[11px] text-slate-400" title={file.file_name}>
        {file.uploaded_by === 'garage' ? 'By your garage · ' : ''}{file.file_name}
      </p>
    </li>
  )
}

function statusCopy(status: string): { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; headline: string; body: string; next: string } {
  const map: Record<string, { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; headline: string; body: string; next: string }> = {
    MANUAL_REVIEW: { tone: 'info', headline: 'Your claim is being reviewed', body: 'A claims officer is going through your claim right now. You do not need to do anything.', next: 'This page updates the moment there is a decision.' },
    SENIOR_REVIEW: { tone: 'info', headline: 'A senior specialist is checking your claim', body: 'High-value or special cases get an extra pair of eyes. This is normal.', next: 'We will update the status here once the review is done.' },
    DOCS_PENDING: { tone: 'warn', headline: 'We need a few documents from you', body: 'Your claim is on hold until the missing documents listed below reach us.', next: 'Send a photo or PDF of each one below — our team verifies every upload, and this page updates the moment they confirm.' },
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
    DOCS_REJECTED: 'We could not verify one of your uploads — please send it again',
    ESTIMATE_UPDATE_PROPOSED: 'Updated repair estimate — your decision is needed',
    ESTIMATE_UPDATED: 'Updated repair estimate applied to your claim',
  }
  return map[template] ?? template
}
