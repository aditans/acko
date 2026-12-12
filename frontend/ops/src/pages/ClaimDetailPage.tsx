import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api, ApiError, fileUrl, type ClaimDetail, type ClaimFile } from '../lib/api'
import { DOC_LABELS, FLAG_META, REQUIRED_DOCS, SETTABLE_STATUSES, STATUS_LABELS, ageTone } from '../lib/opsMeta'
import { ageLabel, formatDateTime, formatINR, hoursSince } from '../lib/format'
import { ActorBadge, FlagChip, StatusBadge } from '../components/claims-ui'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'

export function ClaimDetailPage() {
  const { claimId } = useParams()
  const [claim, setClaim] = useState<ClaimDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [newStatus, setNewStatus] = useState('')
  const [note, setNote] = useState('')
  const [acting, setActing] = useState(false)
  const [dispatchingGarage, setDispatchingGarage] = useState(false)
  const [offeringEstimate, setOfferingEstimate] = useState(false)
  const [rejectArmed, setRejectArmed] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api
      .claim(claimId ?? '')
      .then((c) => {
        setClaim(c)
        setError(null)
        setNewStatus(c.status)
        setRejectArmed(false)
      })
      .catch((e: ApiError) => setError(e.message))
      .finally(() => setLoading(false))
  }, [claimId])

  useEffect(load, [load])

  async function applyStatus() {
    if (!claim || !newStatus) return
    setActing(true)
    try {
      const updated = await api.setStatus(claim.claim_id, newStatus, note.trim() || undefined)
      setClaim(updated)
      setNote('')
      setRejectArmed(false)
      toast.success(`Status set to ${STATUS_LABELS[newStatus] ?? newStatus}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not update the claim.')
    } finally {
      setActing(false)
    }
  }

  async function saveNote() {
    if (!claim || !note.trim()) return
    setActing(true)
    try {
      const updated = await api.addNote(claim.claim_id, note.trim())
      setClaim(updated)
      setNote('')
      toast.success('Note added to the audit trail.')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not add the note.')
    } finally {
      setActing(false)
    }
  }

  /** Verification of a customer-uploaded file. Confirming a file on a DOCS_PENDING
   *  claim marks the document as received and re-runs triage server-side; the
   *  response is the refreshed claim, so status and documents update in place. */
  async function verifyFile(fileId: number, decision: 'CONFIRMED' | 'REJECTED') {
    if (!claim) return
    setActing(true)
    try {
      const updated = await api.verifyFile(claim.claim_id, fileId, decision)
      setClaim(updated)
      toast.success(
        decision === 'CONFIRMED'
          ? 'File confirmed — the document now counts as received.'
          : 'File rejected — the customer is asked to re-send it.',
      )
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not verify the file.')
    } finally {
      setActing(false)
    }
  }

  async function dispatchToGarage() {
    if (!claim || dispatchingGarage) return
    setDispatchingGarage(true)
    try {
      const { review } = await api.dispatchGarageReview(claim.claim_id)
      setClaim((current) => current ? { ...current, garage_review: review } : current)
      toast.success(`Review sent to ${review.garage_name}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send this claim to the garage.')
    } finally {
      setDispatchingGarage(false)
    }
  }

  /** Turns a garage assessment into the customer-facing updated-estimate offer. */
  async function sendOffer(assessmentId: number) {
    if (!claim || offeringEstimate) return
    setOfferingEstimate(true)
    try {
      const updated = await api.sendEstimateOffer(claim.claim_id, assessmentId)
      setClaim(updated)
      toast.success('Updated estimate sent to the customer — waiting for their decision.')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send the estimate offer.')
    } finally {
      setOfferingEstimate(false)
    }
  }

  if (loading)
    return (
      <div className="py-14 text-center text-sm text-muted-foreground">Loading claim…</div>
    )
  if (error || !claim)
    return (
      <div className="space-y-4">
        <Alert variant="destructive">
          <AlertTitle>Couldn't load this claim</AlertTitle>
          <AlertDescription>{error ?? 'Claim not found.'}</AlertDescription>
        </Alert>
        <Link to="/" className="text-sm font-medium text-sky-700 hover:underline">← Back to the queue</Link>
      </div>
    )

  const required = REQUIRED_DOCS[claim.claim_type] ?? []
  const missing = required.filter((doc) => !claim.documents.includes(doc))
  const gross = claim.estimate.reduce((sum, l) => sum + l.amount_inr, 0)
  const hours = hoursSince(claim.status_updated_at)
  const tone = ageTone(hours, claim.status)
  const rejectionPending = newStatus === 'REJECTED' && claim.status !== 'REJECTED'
  const pendingFileCount = claim.files.filter((f) => f.status === 'PENDING').length
  /** Customer photos help the garage but are optional — the workshop can photograph the vehicle itself. */
  const hasDamagePhotos = claim.files.some((f) => f.doc_type === 'PHOTOS' && f.status !== 'REJECTED')
  /** Files grouped by the document they belong to, doc order matching the playbook. */
  const fileGroups = Object.entries(
    claim.files.reduce<Record<string, ClaimFile[]>>((acc, file) => {
      ;(acc[file.doc_type] ??= []).push(file)
      return acc
    }, {}),
  ).sort(([a], [b]) => required.indexOf(a) - required.indexOf(b))

  return (
    <div className="space-y-4">
      <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">← Back to the queue</Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-mono text-2xl font-bold tracking-wide text-slate-900">{claim.claim_id}</h1>
            <StatusBadge status={claim.status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {claim.holder_first_name} · {claim.make_model} ({claim.reg_no}) · {claim.claim_type} · incident {claim.incident_date}
          </p>
        </div>
        {tone === 'ok' ? (
          <Badge variant="secondary">In status {ageLabel(claim.status_updated_at)}</Badge>
        ) : (
          <Badge variant={tone === 'breach' ? 'destructive' : 'warning'}>
            In status {ageLabel(claim.status_updated_at)}{tone === 'breach' ? ' · SLA breached' : ' · ageing'}
          </Badge>
        )}
      </div>

      {claim.flags.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Signals on this claim</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {claim.flags.map((f) => (
              <div key={f} className="flex flex-wrap items-center gap-2">
                <FlagChip flag={f} />
                <span className="text-sm text-muted-foreground">{FLAG_META[f]?.explanation ?? ''}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {claim.engine_decision && (
        <Card className="border-sky-200 bg-sky-50/40">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold tracking-wide text-sky-700 uppercase">Engine decision</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="font-mono text-sm text-slate-800">{claim.engine_decision.reason}</p>
            <p className="text-xs text-muted-foreground">Decided {formatDateTime(claim.engine_decision.at)}</p>
            <Separator />
            <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <div>
                <span className="block text-xs font-medium text-muted-foreground uppercase">Estimated payable</span>
                <span className="font-bold text-slate-900">{formatINR(claim.estimated_payable_inr)}</span>
              </div>
              {claim.status === 'CUSTOMER_CONFIRMATION_PENDING' && claim.policy && (
                <div>
                  <span className="block text-xs font-medium text-muted-foreground uppercase">NCB at stake</span>
                  <span className="font-bold text-slate-900">
                    {formatINR(Math.round((claim.policy.ncb_percent / 100) * claim.policy.base_od_premium_inr))}
                  </span>
                  <span className="block text-xs text-muted-foreground">the customer decides between these two</span>
                </div>
              )}
              {claim.ncb_decision && (
                <div>
                  <span className="block text-xs font-medium text-muted-foreground uppercase">NCB decision</span>
                  <span className="font-bold text-slate-900">{claim.ncb_decision === 'CONTINUE' ? 'Customer chose to continue' : 'Customer withdrew the claim'}</span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>What the customer reported</CardTitle></CardHeader>
            <CardContent>
              <p className="text-sm text-slate-700">{claim.description || '—'}</p>
              <p className="mt-1 text-xs text-muted-foreground">Reported {formatDateTime(claim.reported_at)}</p>
              <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                <Declaration ok={claim.declarations.driver_had_valid_licence} label="Valid driving licence" warn="Missing licence = exclusion" />
                <Declaration ok={!claim.declarations.alcohol_involved} label="No alcohol or drugs" warn="Alcohol involved = exclusion" />
                <Declaration ok={!claim.declarations.commercial_use} label="Private use only" warn="Commercial use = exclusion" />
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <span className="block text-xs text-muted-foreground uppercase">Cause</span>
                  <span className={claim.declarations.cause === 'collision' ? 'text-slate-800' : 'font-semibold text-rose-700'}>
                    {claim.declarations.cause.replaceAll('_', ' ')}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              {required.map((doc) => {
                const has = claim.documents.includes(doc)
                return (
                  <div key={doc} className={`flex items-center justify-between rounded-xl px-3 py-2 ${has ? 'bg-emerald-50/60' : 'bg-slate-50'}`}>
                    <span className={has ? 'text-slate-800' : 'text-muted-foreground'}>{DOC_LABELS[doc] ?? doc}</span>
                    {has ? (
                      <Badge variant="success" className="rounded-md">received</Badge>
                    ) : (
                      <Badge variant="warning" className="rounded-md">missing</Badge>
                    )}
                  </div>
                )
              })}
              {claim.documents.filter((d) => !required.includes(d)).map((doc) => (
                <div key={doc} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-muted-foreground">
                  <span>{DOC_LABELS[doc] ?? doc}</span>
                  <span className="text-xs">extra</span>
                </div>
              ))}
              {missing.length > 0 && (
                <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  Waiting on: {missing.map((d) => DOC_LABELS[d] ?? d).join(', ')}
                  {claim.status === 'DOCS_PENDING' && claim.reminders_sent > 0 ? ` · ${claim.reminders_sent} reminder(s) sent` : ''}
                </p>
              )}
            </CardContent>
          </Card>

          {claim.files.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2">
                  <span>Uploaded files</span>
                  {pendingFileCount > 0 && <Badge variant="warning">{pendingFileCount} to verify</Badge>}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {pendingFileCount > 0 && (
                  <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-900">
                    Check each upload against what the customer reported. Confirming a file marks its document as received and the
                    engine re-runs triage; rejecting it asks the customer to send it again.
                  </p>
                )}
                {fileGroups.map(([docType, files]) => (
                  <div key={docType}>
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{DOC_LABELS[docType] ?? docType}</p>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {files.map((file) => (
                        <FileVerificationCard key={file.id} file={file} claimId={claim.claim_id} acting={acting} onVerify={verifyFile} />
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle>Repair estimate</CardTitle></CardHeader>
            <CardContent>
              {claim.estimate.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Part type</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {claim.estimate.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="text-slate-700">{line.item}</TableCell>
                        <TableCell className="text-muted-foreground">{line.part_type}</TableCell>
                        <TableCell className="text-right font-medium text-slate-800">{formatINR(line.amount_inr)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={2} className="font-semibold">Gross estimate</TableCell>
                      <TableCell className="text-right font-bold">{formatINR(gross)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              ) : (
                <p className="text-sm text-muted-foreground">No estimate lines on this claim.</p>
              )}
            </CardContent>
          </Card>

          <Card className="border-[#d7dfbd]">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                <span>Garage assessment</span>
                {claim.garage_review && <Badge variant={claim.garage_review.status === 'ESTIMATE_SUBMITTED' ? 'success' : 'warning'}>{claim.garage_review.status.replaceAll('_', ' ')}</Badge>}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {claim.claim_type === 'theft' && !claim.garage_review ? (
                <p className="text-sm text-muted-foreground">
                  Theft claim — there is no vehicle to repair, so no garage assessment. The payout is the IDV minus the deductible; verify
                  the FIR and both keys under Uploaded files instead.
                </p>
              ) : !claim.garage_review ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Send the customer&apos;s report, any uploaded photos, and estimate to {claim.garage.name} for an independent repair assessment.
                    The garage cannot change coverage or the insurer&apos;s payout decision.
                  </p>
                  {!hasDamagePhotos && (
                    <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-muted-foreground">
                      No customer photos yet — that&apos;s fine. If the vehicle is at the workshop, the garage photographs it from its own
                      dashboard, and those photos come back here for you to confirm.
                    </p>
                  )}
                  <div className="flex items-center gap-3">
                    <Button disabled={dispatchingGarage} onClick={dispatchToGarage}>
                      {dispatchingGarage ? 'Sending…' : `Send to ${claim.garage.name}`}
                    </Button>
                    <a href="http://localhost:3003" target="_blank" rel="noreferrer" className="text-sm font-medium text-sky-700 hover:underline">
                      Open garage dashboard
                    </a>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid gap-2 text-sm sm:grid-cols-2">
                    <PolicyRow label="Assigned workshop" value={`${claim.garage_review.garage_name} · ${claim.garage_review.garage_id}`} />
                    <PolicyRow label="Sent" value={formatDateTime(claim.garage_review.sent_at)} />
                  </div>
                  {claim.garage_review.status === 'PENDING' && <p className="text-sm text-muted-foreground">Waiting for the garage to review photos and submit its repair estimate.</p>}
                  {claim.garage_review.status === 'MORE_INFO_REQUESTED' && (
                    <>
                      <p className="text-sm text-amber-800">The garage needs more information before it can complete the assessment.</p>
                      <Button disabled={dispatchingGarage} onClick={dispatchToGarage}>
                        {dispatchingGarage ? 'Resending…' : 'Resend to garage'}
                      </Button>
                    </>
                  )}
                  {claim.garage_review.assessments.map((assessment, index) => {
                    const customerEstimate = claim.estimate.reduce((sum, line) => sum + line.amount_inr, 0)
                    const garageEstimate = assessment.estimate.reduce((sum, line) => sum + line.amount_inr, 0)
                    const difference = garageEstimate - customerEstimate
                    return (
                      <div key={assessment.id} className="rounded-lg border border-border bg-slate-50/60 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase">{index === 0 ? 'Latest assessment' : `Previous assessment ${index + 1}`}</span>
                          <span className="text-xs text-muted-foreground">{formatDateTime(assessment.submitted_at)}</span>
                        </div>
                        <p className="mt-2 text-sm font-medium">{assessment.outcome === 'ESTIMATE_PROVIDED' ? 'Repair estimate provided' : 'More information requested'}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Photos: {assessment.photo_assessment.replaceAll('_', ' ').toLowerCase()}
                        </p>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{assessment.note}</p>
                        {assessment.estimate.length > 0 && (
                          <>
                            <Table>
                              <TableHeader><TableRow><TableHead>Garage item</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                              <TableBody>
                                {assessment.estimate.map((line, lineIndex) => (
                                  <TableRow key={`${assessment.id}-${lineIndex}`}>
                                    <TableCell>{line.item}</TableCell>
                                    <TableCell className="capitalize">{line.part_type}</TableCell>
                                    <TableCell className="text-right">{formatINR(line.amount_inr)}</TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                              <TableFooter>
                                <TableRow>
                                  <TableCell colSpan={2}>Customer estimate: {formatINR(customerEstimate)}</TableCell>
                                  <TableCell className="text-right font-bold">Garage: {formatINR(garageEstimate)}</TableCell>
                                </TableRow>
                              </TableFooter>
                            </Table>
                            <p className={`text-xs font-semibold ${difference === 0 ? 'text-muted-foreground' : difference > 0 ? 'text-amber-800' : 'text-sky-800'}`}>
                              Difference from customer&apos;s estimate: {difference > 0 ? '+' : ''}{formatINR(difference)}
                            </p>
                            {index === 0 && assessment.outcome === 'ESTIMATE_PROVIDED' && !claim.estimate_offer?.status && (
                              <Button size="sm" variant="outline" className="mt-2 w-full" disabled={offeringEstimate} onClick={() => sendOffer(assessment.id)}>
                                {offeringEstimate ? 'Sending…' : 'Send this estimate to the customer'}
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })}
                  {claim.estimate_offer && (
                    <div className={`rounded-lg border p-3 ${claim.estimate_offer.status === 'PENDING' ? 'border-sky-200 bg-sky-50/60' : 'border-border bg-slate-50/60'}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase">Updated estimate sent to the customer</span>
                        <Badge
                          variant={claim.estimate_offer.status === 'ACCEPTED' ? 'success' : claim.estimate_offer.status === 'DECLINED' ? 'destructive' : 'warning'}
                          className="rounded-md"
                        >
                          {claim.estimate_offer.status === 'PENDING' ? 'customer deciding' : claim.estimate_offer.status.toLowerCase()}
                        </Badge>
                      </div>
                      <p className="mt-2 text-sm text-slate-700">
                        Customer&apos;s estimate {formatINR(claim.estimate_offer.customer_total_inr)} → proposed{' '}
                        <strong>{formatINR(claim.estimate_offer.proposed_total_inr)}</strong> · recalculated payable{' '}
                        <strong>{formatINR(claim.estimate_offer.proposed_payable_inr)}</strong>
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {claim.estimate_offer.status === 'PENDING' && 'The customer chooses to go ahead or fall back on their tracking page — the claim changes only if they accept.'}
                        {claim.estimate_offer.status === 'ACCEPTED' && `Customer accepted ${formatDateTime(claim.estimate_offer.decided_at ?? '')} — the claim now carries the proposed estimate.`}
                        {claim.estimate_offer.status === 'DECLINED' && `Customer kept their original estimate ${formatDateTime(claim.estimate_offer.decided_at ?? '')}.`}
                      </p>
                    </div>
                  )}
                  <a href="http://localhost:3003" target="_blank" rel="noreferrer" className="inline-flex text-sm font-medium text-sky-700 hover:underline">
                    Open garage dashboard
                  </a>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Audit trail</CardTitle></CardHeader>
            <CardContent>
              {claim.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">No manual actions recorded on this claim yet.</p>
              ) : (
                <ol className="space-y-3">
                  {claim.events.map((e) => (
                    <li key={e.id} className="flex gap-3 text-sm">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-300" />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <ActorBadge actor={e.actor} />
                          <span className="text-xs text-muted-foreground">{formatDateTime(e.at)}</span>
                        </div>
                        <p className="mt-0.5 text-slate-700">{e.type.replaceAll('_', ' ').toLowerCase()}{e.detail ? ` — ${e.detail}` : ''}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Notification outbox</CardTitle></CardHeader>
            <CardContent>
              {claim.notifications.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing sent yet — no automatic messages for this claim.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {claim.notifications.map((n) => (
                    <li key={n.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                      <span className="font-medium text-slate-700">{n.template.replaceAll('_', ' ')} <span className="text-xs text-muted-foreground">→ {n.to_role}</span></span>
                      <span className="text-xs text-muted-foreground">{formatDateTime(n.created_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Act on this claim</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <label className="block">
                <span className="text-xs font-semibold text-muted-foreground uppercase">Set status</span>
                <select
                  className="mt-1 h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50"
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                >
                  {SETTABLE_STATUSES.map((s) => (
                    <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-muted-foreground uppercase">Note (goes to the audit trail)</span>
                <Textarea className="mt-1 min-h-20" value={note} placeholder="Why this decision — future-you will thank present-you" maxLength={2000} onChange={(e) => setNote(e.target.value)} />
              </label>

              {rejectionPending && (
                <Alert variant="destructive">
                  <AlertTitle>Rejection notifies the customer</AlertTitle>
                  <AlertDescription>
                    Confirming a rejection tells the customer. Make sure your note explains why.
                    {!rejectArmed && (
                      <Button size="sm" variant="destructive" className="mt-2 w-full" onClick={() => setRejectArmed(true)}>
                        I understand — arm the rejection
                      </Button>
                    )}
                    {rejectArmed && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="sm" variant="destructive" className="mt-2 w-full">
                            Confirm rejection of {claim.claim_id}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Reject {claim.claim_id}?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This sets the claim to REJECTED and writes a notification to the customer's outbox. This is the step
                              where a human confirms what the engine only recommended.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Go back</AlertDialogCancel>
                            <AlertDialogAction onClick={applyStatus}>Reject and notify</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {newStatus === claim.status ? (
                <Button className="w-full" disabled={acting || !note.trim()} onClick={saveNote}>
                  {acting ? 'Saving…' : 'Add note'}
                </Button>
              ) : rejectionPending ? null : (
                <Button className="w-full" disabled={acting} onClick={applyStatus}>
                  {acting ? 'Saving…' : `Set to ${STATUS_LABELS[newStatus] ?? newStatus}`}
                </Button>
              )}
              <p className="text-center text-[11px] text-muted-foreground">
                Every change is recorded with the actor, the time, and the note.
              </p>
            </CardContent>
          </Card>

          {claim.policy && (
            <Card>
              <CardHeader><CardTitle>Policy</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <PolicyRow label="Policy no" value={claim.policy.policy_no} />
                <PolicyRow label="Period" value={`${claim.policy.start_date} → ${claim.policy.end_date}`} />
                <PolicyRow label="IDV" value={formatINR(claim.policy.idv_inr)} />
                <PolicyRow label="Zero-dep" value={claim.policy.zero_dep_addon ? 'Yes' : 'No'} />
                <PolicyRow label="NCB" value={`${claim.policy.ncb_percent}% of ${formatINR(claim.policy.base_od_premium_inr)}`} />
                <PolicyRow label="Deductible" value={formatINR(1000)} />
                <Separator />
                <p className="text-xs text-muted-foreground">
                  Garage: {claim.garage.name} ({claim.garage.city}) · {claim.garage.network ? 'in network — cashless' : 'out of network — reimbursement'}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

function Declaration({ ok, label, warn }: { ok: boolean; label: string; warn: string }) {
  return (
    <div className={`rounded-xl px-3 py-2 ${ok ? 'bg-emerald-50/60' : 'bg-rose-50 ring-1 ring-inset ring-rose-200'}`}>
      <span className={`block text-xs uppercase ${ok ? 'text-muted-foreground' : 'text-rose-500'}`}>{ok ? '✓' : '✕'} {label}</span>
      {!ok && <span className="text-xs font-semibold text-rose-700">{warn}</span>}
    </div>
  )
}

function PolicyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-slate-800">{value}</span>
    </div>
  )
}

const FILE_STATUS_BADGE: Record<ClaimFile['status'], { variant: 'warning' | 'success' | 'destructive'; label: string }> = {
  PENDING: { variant: 'warning', label: 'to verify' },
  CONFIRMED: { variant: 'success', label: 'confirmed' },
  REJECTED: { variant: 'destructive', label: 'rejected' },
}

/** One uploaded file: preview (image inline, PDF/other as a link), metadata and —
 *  while PENDING — the Confirm / Reject actions. */
function FileVerificationCard({
  file,
  claimId,
  acting,
  onVerify,
}: {
  file: ClaimFile
  claimId: string
  acting: boolean
  onVerify: (fileId: number, decision: 'CONFIRMED' | 'REJECTED') => void
}) {
  const badge = FILE_STATUS_BADGE[file.status]
  const isImage = file.mime_type.startsWith('image/')
  const src = fileUrl(claimId, file.id)

  return (
    <div className={`rounded-xl border p-2.5 ${file.status === 'PENDING' ? 'border-amber-300 bg-amber-50/40' : 'border-border bg-slate-50/60'}`}>
      <a href={src} target="_blank" rel="noreferrer" title="Open full size">
        {isImage ? (
          <img src={src} alt={file.file_name} loading="lazy" className="h-36 w-full rounded-lg border border-border object-cover" />
        ) : (
          <div className="flex h-36 w-full items-center justify-center rounded-lg border border-border bg-white text-sm text-muted-foreground">
            <span className="px-3 text-center">📄 {file.mime_type === 'application/pdf' ? 'PDF document' : 'File'} — click to open</span>
          </div>
        )}
      </a>
      <div className="mt-2 space-y-1.5">
        <p className="truncate text-xs font-medium text-slate-800" title={file.file_name}>{file.file_name}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={badge.variant} className="rounded-md">{badge.label}</Badge>
          {file.uploaded_by === 'garage' && <Badge variant="info" className="rounded-md">from garage</Badge>}
          <span className="text-[11px] text-muted-foreground">{(file.size_bytes / 1024).toFixed(0)} KB</span>
          <span className="text-[11px] text-muted-foreground">· {formatDateTime(file.uploaded_at)}</span>
        </div>
        {file.status === 'CONFIRMED' && file.verified_at && (
          <p className="text-[11px] text-muted-foreground">Verified {formatDateTime(file.verified_at)} by {file.verified_by}</p>
        )}
        {file.status === 'PENDING' && (
          <div className="flex gap-1.5 pt-0.5">
            <Button size="sm" className="h-7 flex-1 text-xs" disabled={acting} onClick={() => onVerify(file.id, 'CONFIRMED')}>
              ✓ Confirm
            </Button>
            <Button size="sm" variant="outline" className="h-7 flex-1 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700" disabled={acting} onClick={() => onVerify(file.id, 'REJECTED')}>
              ✕ Reject
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
