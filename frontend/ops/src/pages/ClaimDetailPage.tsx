import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api, ApiError, type ClaimDetail } from '../lib/api'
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
