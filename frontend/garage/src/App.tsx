import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, ApiError, fileUrl, type EstimateLine, type Garage, type ReviewItem } from './lib/api'

type EstimateDraft = { item: string; part_type: string; amount: string }
type ReviewOutcome = 'ESTIMATE_PROVIDED' | 'NEEDS_MORE_INFO'
type PhotoAssessment = 'MATCHES_DAMAGE' | 'NEEDS_MORE_PHOTOS' | 'NO_PHOTOS'

const PART_TYPES = ['plastic', 'rubber', 'fibreglass', 'glass', 'paint', 'labour', 'metal', 'total']

export default function App() {
  const [garages, setGarages] = useState<Garage[]>([])
  const [garageId, setGarageId] = useState('')
  const [reviews, setReviews] = useState<ReviewItem[]>([])
  const [selected, setSelected] = useState<ReviewItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [outcome, setOutcome] = useState<ReviewOutcome>('ESTIMATE_PROVIDED')
  const [photoAssessment, setPhotoAssessment] = useState<PhotoAssessment>('MATCHES_DAMAGE')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<EstimateDraft[]>([])
  const [uploading, setUploading] = useState(false)
  const photoInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    api.garages()
      .then(({ garages: available }) => {
        setGarages(available)
        setGarageId((current) => current || available[0]?.garage_id || '')
      })
      .catch((cause) => setError(errorMessage(cause)))
  }, [])

  useEffect(() => {
    if (!garageId) return
    let active = true
    setLoading(true)
    setError('')
    api.inbox(garageId)
      .then(({ reviews: assigned }) => {
        if (!active) return
        setReviews(assigned)
        setSelected((current) => assigned.find((item) => item.review.id === current?.review.id) ?? assigned[0] ?? null)
      })
      .catch((cause) => active && setError(errorMessage(cause)))
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [garageId])

  useEffect(() => {
    if (!selected) {
      setLines([])
      setNote('')
      setOutcome('ESTIMATE_PROVIDED')
      setPhotoAssessment('NO_PHOTOS')
      return
    }
    setLines(selected.claim.estimate.map((line) => ({
      item: line.item,
      part_type: line.part_type,
      amount: String(line.amount_inr),
    })))
    setNote('')
    setOutcome('ESTIMATE_PROVIDED')
    setPhotoAssessment(selected.claim.files.some((file) => file.doc_type === 'PHOTOS') ? 'MATCHES_DAMAGE' : 'NO_PHOTOS')
  }, [selected?.review.id, selected?.review.updated_at])

  const currentGarage = garages.find((garage) => garage.garage_id === garageId)
  const latestAssessment = selected?.review.assessments[0]
  const customerTotal = selected?.claim.estimate.reduce((sum, line) => sum + line.amount_inr, 0) ?? 0
  const proposedTotal = lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0)
  const pendingCount = reviews.filter((item) => item.review.status !== 'ESTIMATE_SUBMITTED').length
  const photos = selected?.claim.files.filter((file) => file.doc_type === 'PHOTOS') ?? []
  const assessmentOpen = selected !== null && selected.review.status !== 'ESTIMATE_SUBMITTED'

  function chooseReview(item: ReviewItem) {
    setSelected(item)
    setError('')
    setNotice('')
  }

  function updateLine(index: number, field: keyof EstimateDraft, value: string) {
    setLines((current) => current.map((line, i) => i === index ? { ...line, [field]: value } : line))
  }

  /** The vehicle is at the workshop, so the garage photographs it itself. The
   *  photos go to ops for confirmation like any upload. */
  async function addPhotos(chosen: FileList | null) {
    if (!selected || !garageId || !chosen?.length) return
    // Copy now: the caller clears the input right after this call.
    const files = Array.from(chosen).slice(0, 4)
    setUploading(true)
    setError('')
    setNotice('')
    try {
      const updated = await api.uploadPhotos(selected.review.id, garageId, files)
      setSelected(updated)
      setReviews((current) => current.map((item) => item.review.id === updated.review.id ? updated : item))
      setPhotoAssessment((current) => current === 'NO_PHOTOS' ? 'MATCHES_DAMAGE' : current)
      setNotice(`${files.length} photo(s) added — the claims team confirms them.`)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setUploading(false)
    }
  }

  async function submitAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || !garageId || submitting) return
    const estimate: EstimateLine[] = lines
      .filter((line) => line.item.trim() && line.part_type && line.amount !== '')
      .map((line) => ({ item: line.item.trim(), part_type: line.part_type, amount_inr: Number(line.amount) }))

    if (outcome === 'ESTIMATE_PROVIDED' && estimate.length === 0) {
      setError('Add at least one repair estimate line, or choose “Need more information”.')
      return
    }
    if (photoAssessment === 'NEEDS_MORE_PHOTOS' && outcome !== 'NEEDS_MORE_INFO') {
      setError('Choose “Need more information” when additional photos are required.')
      return
    }

    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const result = await api.submitAssessment(selected.review.id, {
        garage_id: garageId,
        outcome,
        photo_assessment: photoAssessment,
        note: note.trim(),
        estimate,
      })
      const updated: ReviewItem = { review: result.review, claim: result.claim }
      setSelected(updated)
      setReviews((current) => current.map((item) => item.review.id === updated.review.id ? updated : item))
      setNotice(outcome === 'ESTIMATE_PROVIDED' ? 'Repair assessment sent to the claims team.' : 'Additional information request sent to the claims team.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#f2f4f1] text-[#18211f]">
      <header className="border-b border-white/10 bg-[#18211f] text-white">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#d8ed62] text-sm font-black text-[#18211f]">CD</div>
            <div>
              <p className="text-[11px] font-semibold tracking-[0.12em] text-[#c8d0ca] uppercase">ClaimDesk · Workshop</p>
              <h1 className="text-lg font-bold">Garage assessment desk</h1>
            </div>
          </div>
          <label className="flex items-center gap-3 text-sm">
            <span className="text-[#b9c3bc]">Demo garage</span>
            <select
              value={garageId}
              onChange={(event) => { setGarageId(event.target.value); setSelected(null) }}
              className="min-w-56 rounded-lg border border-white/20 bg-[#26312e] px-3 py-2 text-sm text-white outline-none focus:border-[#d8ed62]"
              aria-label="Select garage"
            >
              {garages.map((garage) => <option key={garage.garage_id} value={garage.garage_id}>{garage.name} · {garage.city}</option>)}
            </select>
          </label>
        </div>
      </header>

      <main className="mx-auto grid min-h-[calc(100vh-73px)] max-w-[1500px] lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="border-b border-[#dce2dc] bg-white lg:border-r lg:border-b-0">
          <div className="flex items-end justify-between px-5 pt-6 pb-4">
            <div>
              <p className="text-xs font-semibold tracking-wide text-[#718078] uppercase">Assigned work</p>
              <h2 className="mt-1 text-xl font-bold">Review queue</h2>
            </div>
            <span className="rounded-full bg-[#eef4d8] px-2.5 py-1 text-xs font-bold text-[#42521c]">{pendingCount} open</span>
          </div>
          <div className="border-y border-[#e7ebe7] px-5 py-3 text-xs text-[#64716a]">
            {currentGarage ? `${currentGarage.garage_id} · ${currentGarage.city}` : 'Select a garage'}
          </div>
          {loading ? (
            <p className="px-5 py-8 text-sm text-[#738078]">Loading assigned claims…</p>
          ) : reviews.length === 0 ? (
            <div className="px-5 py-10">
              <p className="text-sm font-semibold">No claims assigned</p>
              <p className="mt-1 text-sm leading-6 text-[#718078]">Claims sent by the operations team will appear here.</p>
            </div>
          ) : (
            <ul className="divide-y divide-[#e7ebe7]">
              {reviews.map((item) => (
                <li key={item.review.id}>
                  <button
                    type="button"
                    onClick={() => chooseReview(item)}
                    className={`w-full px-5 py-4 text-left transition hover:bg-[#f5f7f3] ${selected?.review.id === item.review.id ? 'border-l-4 border-[#879c34] bg-[#f3f6e8] pl-4' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold">{item.claim.claim_id}</span>
                      <ReviewStatus status={item.review.status} />
                    </div>
                    <p className="mt-1 text-sm font-medium">{item.claim.holder_first_name} · {item.claim.make_model}</p>
                    <p className="mt-1 text-xs text-[#718078]">{item.claim.claim_type} · {item.claim.incident_date}</p>
                    <p className="mt-2 text-xs text-[#718078]">{item.claim.files.filter((file) => file.doc_type === 'PHOTOS').length} damage photo file(s)</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p className="mx-5 my-4 rounded-lg bg-[#fff0e8] px-3 py-2 text-sm text-[#9b3a17]" role="alert">{error}</p>}
        </aside>

        <section className="min-w-0 px-4 py-5 sm:px-7 sm:py-7">
          {!selected ? (
            <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
              <span className="text-xs font-bold tracking-[0.15em] text-[#78847c] uppercase">Workshop inbox</span>
              <h2 className="mt-3 max-w-lg text-3xl font-bold">A clear repair assessment helps everyone move forward.</h2>
              <p className="mt-3 max-w-xl text-sm leading-6 text-[#68756d]">Choose an assigned claim to inspect the customer’s photos, compare the submitted estimate, and send your independent repair assessment to ops.</p>
            </div>
          ) : (
            <div className="mx-auto max-w-5xl space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#dce2dc] pb-5">
                <div>
                  <p className="text-xs font-semibold tracking-wide text-[#718078] uppercase">Garage review · {selected.review.garage_name}</p>
                  <h2 className="mt-1 font-mono text-2xl font-bold">{selected.claim.claim_id}</h2>
                  <p className="mt-1 text-sm text-[#64716a]">{selected.claim.holder_first_name} · {selected.claim.make_model} · {selected.claim.reg_no}</p>
                </div>
                <ReviewStatus status={selected.review.status} />
              </div>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
                <div className="space-y-4">
                  <section className="rounded-xl border border-[#dce2dc] bg-white p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold tracking-wide text-[#718078] uppercase">Customer report</p>
                        <p className="mt-1 text-sm font-semibold">{selected.claim.claim_type} · incident {selected.claim.incident_date}</p>
                      </div>
                      <span className="text-xs text-[#718078]">Policy claim status: {selected.claim.status.replaceAll('_', ' ')}</span>
                    </div>
                    <p className="mt-3 text-sm leading-6 text-[#425049]">{selected.claim.description || 'No incident description provided.'}</p>
                  </section>

                  <section className="rounded-xl border border-[#dce2dc] bg-white p-4 sm:p-5">
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold tracking-wide text-[#718078] uppercase">Evidence</p>
                        <h3 className="mt-1 text-lg font-bold">Damage photos</h3>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-[#718078]">{photos.length} photo file(s)</span>
                        {assessmentOpen && (
                          <>
                            <input
                              ref={photoInput}
                              type="file"
                              multiple
                              accept="image/*"
                              capture="environment"
                              className="hidden"
                              onChange={(event) => {
                                void addPhotos(event.target.files)
                                event.target.value = ''
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => photoInput.current?.click()}
                              disabled={uploading}
                              className="rounded-lg border border-[#80943d] bg-[#f0f5dd] px-3 py-1.5 text-xs font-semibold text-[#43551d] transition hover:bg-[#e6eec8] disabled:opacity-50"
                            >
                              {uploading ? 'Uploading…' : '📷 Add photos'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {photos.length === 0 ? (
                      <p className="mt-4 rounded-lg bg-[#f5f7f3] px-3 py-3 text-sm text-[#64716a]">
                        No damage photos yet. If the vehicle is at your workshop, photograph it with “Add photos” — up to 4 images at a time.
                      </p>
                    ) : (
                      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {photos.map((file) => (
                          <a key={file.id} href={fileUrl(file.url)} target="_blank" rel="noreferrer" className="group overflow-hidden rounded-lg border border-[#dce2dc] bg-[#f5f7f3]">
                            {file.mime_type.startsWith('image/') ? (
                              <img src={fileUrl(file.url)} alt={`Damage evidence: ${file.file_name}`} className="aspect-[4/3] w-full object-cover transition group-hover:scale-[1.02]" />
                            ) : (
                              <div className="flex aspect-[4/3] items-center justify-center text-sm font-semibold text-[#46534b]">Open PDF</div>
                            )}
                            <span className="block truncate px-2 py-1.5 text-xs text-[#526057]">
                              {file.uploaded_by === 'garage' ? 'Workshop · ' : 'Customer · '}{file.file_name}
                            </span>
                          </a>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="rounded-xl border border-[#dce2dc] bg-white p-4 sm:p-5">
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold tracking-wide text-[#718078] uppercase">Submitted by customer</p>
                        <h3 className="mt-1 text-lg font-bold">Customer repair estimate</h3>
                      </div>
                      <Money amount={customerTotal} />
                    </div>
                    <EstimateTable lines={selected.claim.estimate} />
                  </section>
                </div>

                <div className="space-y-4">
                  {latestAssessment && (
                    <section className="rounded-xl border border-[#dce2dc] bg-[#eaf0e8] p-4">
                      <p className="text-xs font-bold tracking-wide text-[#58664e] uppercase">Previous garage response</p>
                      <p className="mt-2 text-sm font-semibold">{latestAssessment.outcome.replaceAll('_', ' ')}</p>
                      <p className="mt-1 text-sm leading-6 text-[#526057]">{latestAssessment.note}</p>
                      {latestAssessment.estimate.length > 0 && <EstimateTable lines={latestAssessment.estimate} compact />}
                    </section>
                  )}

                  {selected.review.status === 'ESTIMATE_SUBMITTED' ? (
                    <section className="rounded-xl border border-[#cfdab6] bg-[#f7faec] p-5">
                      <p className="text-xs font-bold tracking-wide text-[#61742e] uppercase">Sent to claims team</p>
                      <h3 className="mt-2 text-lg font-bold">Assessment submitted</h3>
                      <p className="mt-2 text-sm leading-6 text-[#526057]">Your estimate is available to ops for comparison. The insurer will make the coverage and payout decision.</p>
                    </section>
                  ) : (
                    <form onSubmit={submitAssessment} className="space-y-4 rounded-xl border border-[#cbd3cc] bg-white p-4 sm:p-5">
                      <div>
                        <p className="text-xs font-bold tracking-wide text-[#718078] uppercase">Your inspection</p>
                        <h3 className="mt-1 text-lg font-bold">Repair assessment</h3>
                      </div>

                      <label className="block text-sm">
                        <span className="font-semibold text-[#33413a]">Photo assessment</span>
                        <select value={photoAssessment} onChange={(event) => setPhotoAssessment(event.target.value as PhotoAssessment)} className="mt-1.5 block min-h-11 w-full rounded-lg border border-[#cbd3cc] bg-white px-3 text-sm outline-none focus:border-[#7b9133] focus:ring-2 focus:ring-[#dce9a8]">
                          <option value="MATCHES_DAMAGE">Photos support the reported damage</option>
                          <option value="NEEDS_MORE_PHOTOS">Need clearer or additional photos</option>
                          <option value="NO_PHOTOS">No photos available to inspect</option>
                        </select>
                      </label>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#33413a]">Workshop estimate</span>
                          <button type="button" onClick={() => setLines((current) => [...current, { item: '', part_type: 'metal', amount: '' }])} disabled={!assessmentOpen} className="text-xs font-semibold text-[#566a24] hover:underline disabled:opacity-40">+ Add line</button>
                        </div>
                        <div className="mt-2 space-y-2">
                          {lines.map((line, index) => (
                            <div key={index} className="grid grid-cols-1 gap-2 rounded-lg bg-[#f5f7f3] p-2 sm:grid-cols-[1fr_110px_100px_30px]">
                              <input aria-label={`Estimate item ${index + 1}`} value={line.item} onChange={(event) => updateLine(index, 'item', event.target.value)} placeholder="Repair item" disabled={selected.review.status === 'ESTIMATE_SUBMITTED'} className="min-h-10 min-w-0 rounded-md border border-[#d6ddd6] bg-white px-2 text-sm disabled:bg-[#ecefec]" />
                              <select aria-label={`Part type ${index + 1}`} value={line.part_type} onChange={(event) => updateLine(index, 'part_type', event.target.value)} disabled={selected.review.status === 'ESTIMATE_SUBMITTED'} className="min-h-10 rounded-md border border-[#d6ddd6] bg-white px-2 text-sm capitalize disabled:bg-[#ecefec]">
                                {PART_TYPES.map((part) => <option key={part} value={part}>{part}</option>)}
                              </select>
                              <input aria-label={`Amount ${index + 1}`} type="number" min="0" step="1" value={line.amount} onChange={(event) => updateLine(index, 'amount', event.target.value)} placeholder="₹ amount" disabled={selected.review.status === 'ESTIMATE_SUBMITTED'} className="min-h-10 rounded-md border border-[#d6ddd6] bg-white px-2 text-sm disabled:bg-[#ecefec]" />
                              <button type="button" aria-label={`Remove estimate line ${index + 1}`} onClick={() => setLines((current) => current.filter((_, i) => i !== index))} disabled={selected.review.status === 'ESTIMATE_SUBMITTED'} className="text-[#87938b] hover:text-[#a2381d] disabled:opacity-30">×</button>
                            </div>
                          ))}
                          {lines.length === 0 && <p className="rounded-lg bg-[#f5f7f3] px-3 py-3 text-xs text-[#718078]">No estimate lines yet.</p>}
                        </div>
                        <div className="mt-2 flex justify-between border-t border-[#e2e7e1] pt-2 text-sm">
                          <span className="text-[#64716a]">Your assessed total</span>
                          <strong>{formatMoney(proposedTotal)}</strong>
                        </div>
                      </div>

                      <label className="block text-sm">
                        <span className="font-semibold text-[#33413a]">Inspection notes</span>
                        <textarea value={note} onChange={(event) => setNote(event.target.value)} required maxLength={2000} rows={4} placeholder="Describe what you observed and how the estimate was assessed." className="mt-1.5 block w-full resize-y rounded-lg border border-[#cbd3cc] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#7b9133] focus:ring-2 focus:ring-[#dce9a8]" />
                      </label>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button type="button" onClick={() => setOutcome('ESTIMATE_PROVIDED')} className={`min-h-10 rounded-lg border px-3 text-xs font-semibold ${outcome === 'ESTIMATE_PROVIDED' ? 'border-[#80943d] bg-[#f0f5dd] text-[#43551d]' : 'border-[#d6ddd6] text-[#64716a]'}`}>Estimate ready</button>
                        <button type="button" onClick={() => setOutcome('NEEDS_MORE_INFO')} className={`min-h-10 rounded-lg border px-3 text-xs font-semibold ${outcome === 'NEEDS_MORE_INFO' ? 'border-[#bf7a37] bg-[#fff5e9] text-[#824611]' : 'border-[#d6ddd6] text-[#64716a]'}`}>Need more information</button>
                      </div>

                      {error && <p className="rounded-lg bg-[#fff0e8] px-3 py-2 text-sm text-[#9b3a17]" role="alert">{error}</p>}
                      {notice && <p className="rounded-lg bg-[#eff5de] px-3 py-2 text-sm text-[#485921]" role="status">{notice}</p>}

                      <button type="submit" disabled={submitting || !assessmentOpen} className="min-h-11 w-full rounded-lg bg-[#26352e] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#35463d] disabled:cursor-not-allowed disabled:bg-[#aab4ad]">
                        {submitting ? 'Sending assessment…' : outcome === 'NEEDS_MORE_INFO' ? 'Request more information' : 'Send assessment to ops'}
                      </button>
                      <p className="text-xs leading-5 text-[#718078]">This is a repair assessment only. Coverage, claim status, and insurer payout remain with the claims team.</p>
                    </form>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

function EstimateTable({ lines, compact = false }: { lines: EstimateLine[]; compact?: boolean }) {
  if (lines.length === 0) return <p className="mt-3 text-sm text-[#718078]">No estimate lines provided.</p>
  return (
    <div className="mt-3 divide-y divide-[#e8ece7]">
      {lines.map((line, index) => (
        <div key={`${line.item}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span className="min-w-0 font-medium text-[#35433c]">{line.item}<span className="ml-2 text-xs font-normal capitalize text-[#849087]">{line.part_type}</span></span>
          <span className={compact ? 'text-xs font-semibold text-[#33413a]' : 'font-semibold text-[#33413a]'}>{formatMoney(line.amount_inr)}</span>
        </div>
      ))}
    </div>
  )
}

function ReviewStatus({ status }: { status: string }) {
  const label = status === 'PENDING' ? 'Needs review' : status === 'MORE_INFO_REQUESTED' ? 'Reopened' : 'Submitted'
  const tone = status === 'PENDING' ? 'bg-[#fff0d9] text-[#835317]' : status === 'MORE_INFO_REQUESTED' ? 'bg-[#fff0e8] text-[#9b3a17]' : 'bg-[#eaf2d8] text-[#4c6220]'
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${tone}`}>{label}</span>
}

function Money({ amount }: { amount: number }) {
  return <span className="font-mono text-sm font-bold text-[#34423b]">{formatMoney(amount)}</span>
}

function formatMoney(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`
}

function errorMessage(cause: unknown): string {
  return cause instanceof ApiError ? cause.message : 'Something went wrong. Please retry.'
}