import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError, rememberClaim, type FileClaimResponse, type Garage, type Policy } from '../lib/api'
import { CLAIM_TYPE_META, DOC_LABELS, PART_TYPES, REQUIRED_DOCS } from '../lib/claimMeta'
import { formatINR, todayIst } from '../lib/format'
import { Banner, Card, Field, inputClasses } from '../components/ui'
import { PickedFilePreview } from '../components/PickedFilePreview'

const STEPS = ['Policy', 'Incident', 'Garage', 'Documents & estimate', 'Review']
/** A stolen car isn't going to a garage — step 3 asks for the police report instead. */
const THEFT_STEPS = ['Policy', 'Incident', 'Police report (FIR)', 'Documents', 'Review']

export function FileClaim() {
  const navigate = useNavigate()
  const [step, setStep] = useState(0)

  // Step 1 — policy
  const [policyNo, setPolicyNo] = useState('')
  const [regNo, setRegNo] = useState('')
  const [policy, setPolicy] = useState<Policy | null>(null)

  // Step 2 — incident
  const [claimType, setClaimType] = useState('')
  const [incidentDate, setIncidentDate] = useState('')
  const [description, setDescription] = useState('')

  // Step 3 — garage
  const [garages, setGarages] = useState<Garage[]>([])
  const [garageId, setGarageId] = useState('')
  const [allCities, setAllCities] = useState(false)

  // Step 4 — documents + estimate
  const [docs, setDocs] = useState<Set<string>>(new Set())
  const [docFiles, setDocFiles] = useState<Record<string, File[]>>({})
  const [lines, setLines] = useState<{ item: string; part_type: string; amount_inr: string }[]>([])

  // Submit
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FileClaimResponse | null>(null)
  const [uploadFailedDocs, setUploadFailedDocs] = useState<string[]>([])
  /** Hidden file inputs, keyed by the document they belong to — the 📷 buttons click these. */
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({})

  useEffect(() => {
    if (step === 2 && garages.length === 0) {
      api
        .listGarages()
        .then((res) => setGarages(res.garages))
        .catch((e: ApiError) => setError(e.message))
    }
  }, [step, garages.length])

  const requiredDocs = claimType ? REQUIRED_DOCS[claimType] : []
  const garagesToShow = useMemo(
    () => (allCities || !policy ? garages : garages.filter((g) => g.city === policy.city)),
    [garages, policy, allCities],
  )
  const estimateTotal = lines.reduce((sum, l) => sum + (Number(l.amount_inr) || 0), 0)
  const isTheft = claimType === 'theft'
  /** The filing contract needs a garage_id even for theft, where it changes nothing
   *  (theft always goes to senior review on IDV). Use a network garage in the
   *  policy's city so the customer is never asked where a stolen car is repaired. */
  const theftGarageId = useMemo(() => {
    const local = garages.filter((g) => g.city === policy?.city)
    return (local.find((g) => g.network) ?? local[0] ?? garages.find((g) => g.network) ?? garages[0])?.garage_id ?? ''
  }, [garages, policy])
  const firFiles = docFiles.FIR ?? []

  async function verifyPolicy() {
    setError(null)
    try {
      const found = await api.lookupPolicy(policyNo.trim(), regNo.trim())
      setPolicy(found)
      setStep(1)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not verify the policy. Please try again.')
    }
  }

  function toggleDoc(doc: string) {
    setDocs((prev) => {
      const next = new Set(prev)
      if (next.has(doc)) {
        next.delete(doc)
        // Unticking the repair estimate also drops any estimate lines — the widget
        // (and its data) only exist while the customer is attaching that document.
        if (doc === 'REPAIR_ESTIMATE') setLines([])
      } else {
        next.add(doc)
      }
      return next
    })
    if (docs.has(doc)) setDocFiles((prev) => ({ ...prev, [doc]: [] }))
  }

  function addDocFiles(doc: string, chosen: FileList | null) {
    if (!chosen?.length) return
    // Copy the FileList NOW: it is a live view of the input, and the caller clears
    // the input right after this call — reading it inside the state updater would
    // see an already-emptied list and silently drop every chosen file.
    const incoming = Array.from(chosen)
    setDocFiles((prev) => ({ ...prev, [doc]: [...(prev[doc] ?? []), ...incoming].slice(0, 4) }))
  }

  /** Attaching the FIR picture also ticks the FIR document; ops verifies the file. */
  function attachFir(chosen: FileList | null) {
    if (!chosen?.length) return
    addDocFiles('FIR', chosen)
    setDocs((prev) => new Set(prev).add('FIR'))
  }

  function removeDocFile(doc: string, index: number) {
    setDocFiles((prev) => ({ ...prev, [doc]: (prev[doc] ?? []).filter((_, i) => i !== index) }))
  }

  async function submit() {
    setSubmitting(true)
    setError(null)
    try {
      const res = await api.fileClaim({
        policy_no: policy!.policy_no,
        claim_type: claimType,
        incident_date: incidentDate,
        garage_id: isTheft ? theftGarageId : garageId,
        description: description.trim(),
        declarations: {
          driver_had_valid_licence: true,
          alcohol_involved: false,
          commercial_use: false,
          cause: 'collision',
        },
        documents_submitted: [...docs],
        estimate: isTheft
          ? [{ item: 'Vehicle (theft)', part_type: 'total', amount_inr: policy!.idv_inr }]
          : docs.has('REPAIR_ESTIMATE')
            ? lines.map((l) => ({ item: l.item.trim(), part_type: l.part_type, amount_inr: Number(l.amount_inr) }))
            : [],
      })
      rememberClaim(res.claim_id)
      // The claim is filed — now push the attached files up. A failed upload never
      // loses the claim: the customer can send the files from the tracking page.
      const failed: string[] = []
      for (const [doc, files] of Object.entries(docFiles)) {
        if (!files.length) continue
        try {
          await api.uploadClaimFiles(res.claim_id, doc, files)
        } catch {
          failed.push(DOC_LABELS[doc] ?? doc)
        }
      }
      setUploadFailedDocs(failed)
      setResult(res)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not file the claim. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (result) {
    return <FiledSuccess result={result} uploadFailedDocs={uploadFailedDocs} onTrack={() => navigate(`/track/${result.claim_id}`)} />
  }

  return (
    <div className="mx-auto max-w-xl">
      <StepIndicator step={step} steps={isTheft ? THEFT_STEPS : STEPS} />

      {error && (
        <div className="mb-4">
          <Banner tone="error">{error}</Banner>
        </div>
      )}

      {step === 0 && (
        <Card>
          <h2 className="text-lg font-bold text-slate-900">Find your policy</h2>
          <p className="mt-1 text-sm text-slate-500">Both are printed on your policy document.</p>
          <div className="mt-4 space-y-4">
            <Field label="Policy number" hint="Starts with MP-">
              <input className={inputClasses} value={policyNo} onChange={(e) => setPolicyNo(e.target.value)} placeholder="MP-1006" autoComplete="off" />
            </Field>
            <Field label="Vehicle registration number">
              <input
                className={inputClasses}
                value={regNo}
                onChange={(e) => setRegNo(e.target.value.toUpperCase())}
                placeholder="KA-03-LM-4321"
                autoComplete="off"
              />
            </Field>
            <button
              className="w-full rounded-xl bg-sky-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300"
              disabled={!policyNo.trim() || !regNo.trim()}
              onClick={verifyPolicy}
            >
              Find my policy
            </button>
          </div>
        </Card>
      )}

      {step === 1 && policy && (
        <div className="space-y-4">
          <PolicyCard policy={policy} onWrong={() => { setPolicy(null); setPolicyNo(''); setRegNo(''); setStep(0) }} />
          <Card>
            <h2 className="text-lg font-bold text-slate-900">What happened?</h2>
            <div className="mt-4 space-y-4">
              <Field label="Type of claim">
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(CLAIM_TYPE_META).map(([value, meta]) => (
                    <button
                      key={value}
                      onClick={() => setClaimType(value)}
                      className={`rounded-xl border px-3 py-3 text-left transition ${
                        claimType === value ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600' : 'border-slate-300 bg-white hover:border-slate-400'
                      }`}
                    >
                      <span className="block text-sm font-semibold text-slate-900">{meta.label}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">{meta.hint}</span>
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Date of the incident">
                <input type="date" className={inputClasses} value={incidentDate} max={todayIst()} onChange={(e) => setIncidentDate(e.target.value)} />
              </Field>
              <Field label="What happened?" hint="A line or two is enough — e.g. “Someone hit my parked car in the basement.”">
                <textarea className={`${inputClasses} min-h-24`} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <WizardButtons
                onBack={() => setStep(0)}
                onNext={() => setStep(2)}
                nextDisabled={!claimType || !incidentDate}
              />
            </div>
          </Card>
        </div>
      )}

      {step === 2 && isTheft && (
        <Card>
          <h2 className="text-lg font-bold text-slate-900">Police report (FIR)</h2>
          <p className="mt-1 text-sm text-slate-500">
            For a stolen car we need the FIR you filed with the police. Take a clear photo of it (or attach the PDF) — our claims team
            checks it against your claim before anything moves forward.
          </p>
          <input
            ref={(el) => {
              fileInputs.current.FIR_STEP = el
            }}
            type="file"
            multiple
            accept="image/*,application/pdf"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              attachFir(e.target.files)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => fileInputs.current.FIR_STEP?.click()}
            className="mt-4 w-full rounded-xl border-2 border-dashed border-slate-300 px-4 py-6 text-sm font-medium text-slate-600 transition hover:border-sky-400 hover:text-sky-700"
          >
            📷 {firFiles.length > 0 ? 'Add another page' : 'Photograph or attach your FIR'}
          </button>
          <p className="mt-2 text-[11px] text-slate-400">Images or PDF, up to 5 MB each · up to 4 files.</p>
          {firFiles.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {firFiles.map((file, index) => (
                <PickedFilePreview key={`${file.name}-${index}`} file={file} onRemove={() => removeDocFile('FIR', index)} />
              ))}
            </ul>
          )}
          {firFiles.length === 0 && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
              No FIR yet? You can still file now — the claim waits for it, and you can send it from the tracking page.
            </p>
          )}
          <div className="mt-4">
            <WizardButtons onBack={() => setStep(1)} onNext={() => setStep(3)} nextDisabled={false} nextLabel={firFiles.length > 0 ? 'Continue' : 'Skip for now'} />
          </div>
        </Card>
      )}

      {step === 2 && !isTheft && (
        <Card>
          <h2 className="text-lg font-bold text-slate-900">Where will the car be repaired?</h2>
          <p className="mt-1 text-sm text-slate-500">Network garages are cashless — you pay nothing upfront beyond your deductible.</p>
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={allCities} onChange={(e) => setAllCities(e.target.checked)} />
            Show garages in all cities
          </label>
          <div className="mt-4 space-y-2">
            {garagesToShow.map((g) => (
              <button
                key={g.garage_id}
                onClick={() => setGarageId(g.garage_id)}
                className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition disabled:opacity-60 ${
                  garageId === g.garage_id ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600' : 'border-slate-200 bg-white hover:border-slate-400'
                }`}
              >
                <span>
                  <span className="block text-sm font-semibold text-slate-900">{g.name}</span>
                  <span className="text-xs text-slate-500">{g.city}</span>
                </span>
                {g.network ? (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">Cashless</span>
                ) : (
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20">Pay & get reimbursed</span>
                )}
              </button>
            ))}
            {garagesToShow.length === 0 && <p className="py-6 text-center text-sm text-slate-400">No garages found — tick “all cities”.</p>}
          </div>
          <div className="mt-4">
            <WizardButtons onBack={() => setStep(1)} onNext={() => setStep(3)} nextDisabled={!garageId} />
          </div>
        </Card>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <Card>
            <h2 className="text-lg font-bold text-slate-900">Which documents do you have now?</h2>
            <p className="mt-1 text-sm text-slate-500">
              Tick what you can share today — and attach a photo or PDF if you have it in hand. Anything missing can be sent later
              from the tracking page.
            </p>
            <div className="mt-4 space-y-2">
              {requiredDocs.map((doc) => (
                <div key={doc} className="rounded-xl border border-slate-200 px-4 py-3">
                  <label className="flex items-center gap-3 text-sm text-slate-800">
                    <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={docs.has(doc)} onChange={() => toggleDoc(doc)} />
                    {DOC_LABELS[doc] ?? doc}
                  </label>
                  {docs.has(doc) && doc === 'REPAIR_ESTIMATE' && (
                    <p className="mt-2 ml-7 text-[11px] text-slate-500">
                      Enter the amounts line by line below — no photo needed here. Our partner garage checks the actual value on the
                      car and the claims officer confirms the final amount.
                    </p>
                  )}
                  {docs.has(doc) && doc !== 'REPAIR_ESTIMATE' && (
                    <div className="mt-2 ml-7">
                      <input
                        ref={(el) => {
                          fileInputs.current[doc] = el
                        }}
                        type="file"
                        multiple
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          addDocFiles(doc, e.target.files)
                          e.target.value = ''
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputs.current[doc]?.click()}
                          className="cursor-pointer rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-sky-400 hover:text-sky-700"
                        >
                          📷 Attach photo / file
                        </button>
                        <p className="text-[11px] text-slate-400">Images or PDF, up to 5 MB each · up to 4 files. Our team verifies every upload.</p>
                      </div>
                      {(docFiles[doc] ?? []).length > 0 && (
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {(docFiles[doc] ?? []).map((file, index) => (
                            <PickedFilePreview key={`${file.name}-${index}`} file={file} onRemove={() => removeDocFile(doc, index)} />
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          {!isTheft && docs.has('REPAIR_ESTIMATE') && (
            <Card>
              <h2 className="text-lg font-bold text-slate-900">Repair estimate</h2>
              <p className="mt-1 text-sm text-slate-500">The amounts from your garage&apos;s estimate, line by line. Our partner garage verifies the actual value and the claims officer confirms the final amount.</p>
              <div className="mt-4 space-y-3">
                {lines.map((line, index) => (
                  <div key={index} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1fr_130px_110px_36px]">
                    <input
                      className={inputClasses}
                      placeholder="Part / work, e.g. Front bumper"
                      value={line.item}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, item: e.target.value } : l)))}
                    />
                    <select
                      className={inputClasses}
                      value={line.part_type}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, part_type: e.target.value } : l)))}
                    >
                      <option value="">Material…</option>
                      {PART_TYPES.map((pt) => (
                        <option key={pt} value={pt}>{pt}</option>
                      ))}
                    </select>
                    <input
                      className={inputClasses}
                      type="number"
                      min={0}
                      placeholder="₹"
                      value={line.amount_inr}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, amount_inr: e.target.value } : l)))}
                    />
                    <button
                      className="rounded-xl px-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
                      aria-label="Remove line"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button
                  className="w-full rounded-xl border border-dashed border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:border-sky-400 hover:text-sky-700"
                  onClick={() => setLines((prev) => [...prev, { item: '', part_type: '', amount_inr: '' }])}
                >
                  + Add a line
                </button>
                {lines.length > 0 && (
                  <p className="text-right text-sm text-slate-500">
                    Estimated repair cost: <span className="font-semibold text-slate-800">{formatINR(estimateTotal)}</span>
                  </p>
                )}
              </div>
            </Card>
          )}

          {!isTheft && !docs.has('REPAIR_ESTIMATE') && (
            <Banner tone="info">
              Tick “Garage repair estimate” above to enter estimate lines — or leave it to your garage, and the claims officer adds
              them during the review.
            </Banner>
          )}

          {isTheft && (
            <Banner tone="info">
              For theft, your payout is based on the car&apos;s insured value (IDV: {formatINR(policy?.idv_inr)}) minus the deductible —
              no repair estimate is needed. An FIR copy and both keys are required.
            </Banner>
          )}

          <Card>
            <WizardButtons onBack={() => setStep(2)} onNext={() => setStep(4)} nextDisabled={false} />
          </Card>
        </div>
      )}

      {step === 4 && policy && (
        <div className="space-y-4">
          <Card>
            <h2 className="text-lg font-bold text-slate-900">Review and file</h2>
            <dl className="mt-4 divide-y divide-slate-100 text-sm">
              <Row label="Policy" value={`${policy.policy_no} · ${policy.vehicle.make_model} (${policy.vehicle.reg_no})`} />
              <Row label="Claim type" value={CLAIM_TYPE_META[claimType]?.label ?? claimType} />
              <Row label="Incident date" value={incidentDate} />
              {isTheft ? (
                <Row label="Police report (FIR)" value={firFiles.length > 0 ? `${firFiles.length} file(s) — our team verifies it` : 'Not attached — send it later'} />
              ) : (
                <Row label="Garage" value={garages.find((g) => g.garage_id === garageId)?.name ?? garageId} />
              )}
              <Row label="Documents you have" value={docs.size > 0 ? [...docs].map((d) => DOC_LABELS[d] ?? d).join(', ') : 'None yet'} />
              <Row
                label="Files attached"
                value={
                  Object.entries(docFiles).filter(([, files]) => files.length > 0).map(([doc, files]) => `${DOC_LABELS[doc] ?? doc} (${files.length})`).join(', ') ||
                  'None — can be added later'
                }
              />
              <Row
                label="Repair estimate"
                value={
                  isTheft
                    ? `Vehicle (theft) — ${formatINR(policy.idv_inr)}`
                    : docs.has('REPAIR_ESTIMATE')
                      ? lines.length > 0
                        ? `${lines.length} line(s), ${formatINR(estimateTotal)}`
                        : 'No lines added yet'
                      : 'Not attached — the claims officer can add it'
                }
              />
            </dl>
            <div className="mt-4">
              <button
                className="w-full rounded-xl bg-sky-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                disabled={submitting}
                onClick={submit}
              >
                {submitting ? 'Filing and uploading…' : 'File my claim'}
              </button>
            </div>
          </Card>
          <button className="w-full text-center text-sm text-slate-500 hover:text-slate-700" onClick={() => setStep(3)}>
            ← Back
          </button>
        </div>
      )}
    </div>
  )
}

function FiledSuccess({ result, uploadFailedDocs, onTrack }: { result: FileClaimResponse; uploadFailedDocs: string[]; onTrack: () => void }) {
  return (
    <div className="mx-auto max-w-xl">
      <Card className="border-emerald-200 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">✓</div>
        <h2 className="mt-4 text-xl font-bold text-slate-900">Your claim is filed</h2>
        <p className="mt-1 text-sm text-slate-500">Keep this claim number — it is your reference for everything.</p>
        <p className="mt-4 rounded-xl bg-slate-50 py-3 font-mono text-2xl font-bold tracking-wider text-slate-900">{result.claim_id}</p>
        {uploadFailedDocs.length > 0 && (
          <div className="mt-4 text-left">
            <Banner tone="warn">
              Some files could not be uploaded ({uploadFailedDocs.join(', ')}). Your claim is safe — send them from the tracking page
              instead.
            </Banner>
          </div>
        )}
        <div className="mt-5 space-y-2 text-left text-sm text-slate-600">
          <p>• A claims officer will review it — you will see every update on the tracking page.</p>
          <p>• Attached files go to our team for verification — track their status on your claim page.</p>
          <p>• We sent you an acknowledgement (it is in the notification list on your claim page).</p>
        </div>
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <button className="rounded-xl bg-sky-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800" onClick={onTrack}>
            Track this claim
          </button>
          <Link to="/" className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            Back home
          </Link>
        </div>
      </Card>
    </div>
  )
}

function PolicyCard({ policy, onWrong }: { policy: Policy; onWrong: () => void }) {
  return (
    <Card className="border-sky-200">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wide text-sky-700 uppercase">Policy verified</p>
          <p className="mt-1 text-lg font-bold text-slate-900">
            {policy.vehicle.make_model} <span className="font-mono text-sm font-medium text-slate-500">{policy.vehicle.reg_no}</span>
          </p>
          <p className="text-sm text-slate-500">
            {policy.holder_first_name} · active till {policy.end_date}
          </p>
        </div>
        <button className="text-xs font-medium text-slate-400 hover:text-slate-600" onClick={onWrong}>
          Not your policy?
        </button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-50 px-2 py-2">
          <p className="text-[11px] text-slate-500 uppercase">IDV</p>
          <p className="text-sm font-semibold text-slate-800">{formatINR(policy.idv_inr)}</p>
        </div>
        <div className="rounded-xl bg-slate-50 px-2 py-2">
          <p className="text-[11px] text-slate-500 uppercase">Zero-dep</p>
          <p className="text-sm font-semibold text-slate-800">{policy.zero_dep_addon ? 'Included' : 'No'}</p>
        </div>
        <div className="rounded-xl bg-slate-50 px-2 py-2">
          <p className="text-[11px] text-slate-500 uppercase">NCB</p>
          <p className="text-sm font-semibold text-slate-800">{policy.ncb_percent}%</p>
        </div>
      </div>
    </Card>
  )
}

function StepIndicator({ step, steps }: { step: number; steps: string[] }) {
  return (
    <ol className="mb-6 flex flex-wrap items-center gap-1.5 text-xs">
      {steps.map((name, index) => (
        <li key={name} className="flex items-center gap-1.5">
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-full font-semibold ${
              index < step ? 'bg-sky-600 text-white' : index === step ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-600' : 'bg-slate-100 text-slate-400'
            }`}
          >
            {index < step ? '✓' : index + 1}
          </span>
          <span className={index === step ? 'font-semibold text-slate-800' : 'text-slate-400'}>{name}</span>
          {index < steps.length - 1 && <span className="mx-1 text-slate-300">·</span>}
        </li>
      ))}
    </ol>
  )
}

function WizardButtons({
  onBack,
  onNext,
  nextDisabled,
  nextLabel = 'Continue',
}: {
  onBack: () => void
  onNext: () => void
  nextDisabled: boolean
  nextLabel?: string
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <button className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50" onClick={onBack}>
        ← Back
      </button>
      <button
        className="rounded-xl bg-sky-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300"
        onClick={onNext}
        disabled={nextDisabled}
      >
        {nextLabel}
      </button>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:justify-between">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-medium text-slate-900 sm:text-right">{value}</dd>
    </div>
  )
}
