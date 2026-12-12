import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, rememberClaim, streamAgentChat, type AgentChatMessage, type AgentEvent, type FileClaimPayload } from '../lib/api'
import { Card } from '../components/ui'

interface ClaimPreview {
  status: string
  rule_id: string
  reason: string
  estimated_payable_inr: number
  flags: string[]
  missing_documents: string[]
}

export function ClaimAssistantStub() {
  const [messages, setMessages] = useState<AgentChatMessage[]>([])
  const [input, setInput] = useState('')
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [preview, setPreview] = useState<ClaimPreview | null>(null)
  const [previewDraft, setPreviewDraft] = useState<FileClaimPayload | null>(null)
  const [claimId, setClaimId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const confirmationStarted = useRef(false)

  async function runTurn(history: AgentChatMessage[], confirm = false) {
    setBusy(true)
    setError(null)
    setPreview(null)
    setPreviewDraft(null)
    setClaimId(null)
    let responseText = ''
    let candidateDraft: FileClaimPayload | null = null

    try {
      for await (const event of streamAgentChat(history, confirm)) {
        if (event.type !== 'done') setEvents((current) => [...current, event])
        if (event.type === 'tool_call' && event.name === 'preview_claim') {
          candidateDraft = event.args as unknown as FileClaimPayload
        }
        if (event.type === 'text') responseText += event.text
        if (event.type === 'error') setError(event.message)
        if (event.type === 'filed') {
          setClaimId(event.claim_id)
          rememberClaim(event.claim_id)
        }
        if (event.type === 'tool_result' && event.name === 'preview_claim') {
          const result = event.result as Partial<ClaimPreview> & { filed?: boolean; error?: string }
          if (!result.error && candidateDraft && result.status && typeof result.estimated_payable_inr === 'number') {
            setPreview({
              status: result.status,
              rule_id: result.rule_id ?? '',
              reason: result.reason ?? '',
              estimated_payable_inr: result.estimated_payable_inr,
              flags: result.flags ?? [],
              missing_documents: result.missing_documents ?? [],
            })
            setPreviewDraft(candidateDraft)
          }
        }
      }
      if (responseText.trim()) setMessages((current) => [...current, { role: 'assistant', content: responseText.trim() }])
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The assistant could not respond. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = input.trim()
    if (!content || busy) return
    const history = [...messages, { role: 'user' as const, content }]
    setMessages(history)
    setInput('')
    void runTurn(history)
  }

  async function confirmFiling() {
    if (!preview || !previewDraft || busy || claimId || confirmationStarted.current) return
    confirmationStarted.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await api.fileClaim(previewDraft)
      rememberClaim(result.claim_id)
      setClaimId(result.claim_id)
      setPreview(null)
      setPreviewDraft(null)
    } catch (caught) {
      confirmationStarted.current = false
      setError(caught instanceof ApiError ? caught.message : 'Could not file the claim. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Level 3A · customer filing</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">Tell us what happened</h1>
      <p className="mt-2 text-sm leading-6 text-slate-600">I can help gather the details, check your policy, and prepare a claim for your review.</p>

      {error && (
        <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
          {error}
          {error.includes('ACKO_LLM_API_KEY') && <p className="mt-1 text-xs">The assistant is unavailable until the backend is configured.</p>}
        </div>
      )}

      <Card className="mt-5 overflow-hidden p-0">
        <div className="max-h-[52vh] min-h-64 space-y-4 overflow-y-auto p-4 sm:p-6" aria-live="polite">
          <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-slate-100 px-4 py-3 text-sm leading-6 text-slate-700">
            Hello. Tell me what happened, and include your policy number and vehicle registration if you have them. I will ask about anything important that is missing.
          </div>
          {messages.map((message, index) => (
            <div
              key={`${message.role}-${index}`}
              className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-6 ${
                message.role === 'user' ? 'ml-auto rounded-tr-sm bg-sky-700 text-white' : 'rounded-tl-sm bg-slate-100 text-slate-700'
              }`}
            >
              {message.content}
            </div>
          ))}
          {busy && <p className="text-sm text-slate-500">Working through your details…</p>}
        </div>

        <form onSubmit={sendMessage} className="border-t border-slate-200 p-3 sm:p-4">
          <label htmlFor="claim-message" className="sr-only">Describe what happened</label>
          <textarea
            id="claim-message"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            disabled={busy || !!claimId}
            maxLength={4000}
            rows={3}
            placeholder="For example: Someone hit my parked car yesterday…"
            className="block w-full resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/30 disabled:bg-slate-50"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-400">Enter to send · Shift+Enter for a new line</span>
            <button
              type="submit"
              disabled={!input.trim() || busy || !!claimId}
              className="min-h-10 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      </Card>

      {events.length > 0 && (
        <Card className="mt-4">
          <h2 className="text-sm font-semibold text-slate-900">Assistant activity</h2>
          <ol className="mt-3 space-y-2">
            {events.map((event, index) => <ActivityRow key={`${event.type}-${index}`} event={event} />)}
          </ol>
        </Card>
      )}

      {preview && !claimId && (
        <Card className="mt-4 border-sky-200">
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Review before filing</p>
          <h2 className="mt-2 text-lg font-bold text-slate-900">{preview.status.replaceAll('_', ' ')}</h2>
          <p className="mt-1 text-sm text-slate-600">Estimated payout: <strong>₹{preview.estimated_payable_inr.toLocaleString('en-IN')}</strong></p>
          {preview.reason && <p className="mt-2 text-sm leading-6 text-slate-600">{preview.reason}</p>}
          {preview.missing_documents.length > 0 && (
            <p className="mt-2 text-sm text-slate-600">Still needed: {preview.missing_documents.join(', ')}</p>
          )}
          {preview.flags.length > 0 && <p className="mt-1 text-xs text-slate-500">Flags: {preview.flags.join(', ')}</p>}
          {previewDraft && <PreviewDetails draft={previewDraft} />}
          <button
            type="button"
            disabled={busy || !previewDraft}
            onClick={confirmFiling}
            className="mt-4 min-h-11 w-full rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:bg-slate-300 sm:w-auto"
          >
            {busy ? 'Filing…' : 'Confirm and file this claim'}
          </button>
        </Card>
      )}

      {claimId && (
        <Card className="mt-4 border-emerald-200">
          <p className="text-sm font-semibold text-emerald-800">Claim filed</p>
          <p className="mt-1 font-mono text-lg font-bold text-slate-900">{claimId}</p>
          <Link to={`/track/${claimId}`} className="mt-3 inline-flex text-sm font-semibold text-sky-700 hover:underline">
            Track this claim
          </Link>
        </Card>
      )}

      <div className="mt-5 flex flex-wrap gap-4 text-sm">
        <Link to="/file" className="font-semibold text-sky-700 hover:underline">Use guided filing</Link>
        <Link to="/" className="text-slate-500 hover:underline">Back home</Link>
      </div>
    </div>
  )
}

function PreviewDetails({ draft }: { draft: FileClaimPayload }) {
  return (
    <dl className="mt-4 grid gap-2 border-t border-slate-200 pt-4 text-sm sm:grid-cols-[130px_1fr]">
      <dt className="text-slate-500">Policy</dt><dd className="font-medium text-slate-800">{draft.policy_no}</dd>
      <dt className="text-slate-500">Incident</dt><dd className="font-medium text-slate-800">{draft.claim_type} · {draft.incident_date}</dd>
      <dt className="text-slate-500">Garage</dt><dd className="font-medium text-slate-800">{draft.garage_id}</dd>
      <dt className="text-slate-500">Description</dt><dd className="text-slate-700">{draft.description || 'Not provided'}</dd>
      <dt className="text-slate-500">Cause</dt><dd className="text-slate-700">{draft.declarations.cause}</dd>
      <dt className="text-slate-500">Estimate</dt>
      <dd className="text-slate-700">
        {draft.estimate.length > 0
          ? draft.estimate.map((line) => `${line.item} (${line.part_type}): ₹${line.amount_inr.toLocaleString('en-IN')}`).join('; ')
          : 'No estimate lines'}
      </dd>
      <dt className="text-slate-500">Documents on hand</dt>
      <dd className="text-slate-700">{draft.documents_submitted.length ? draft.documents_submitted.join(', ') : 'None yet'}</dd>
    </dl>
  )
}

function ActivityRow({ event }: { event: AgentEvent }) {
  if (event.type === 'tool_call') {
    return (
      <li className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
        <details>
          <summary className="cursor-pointer font-semibold text-slate-700">Called {event.name}</summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-[11px]">{JSON.stringify(event.args, null, 2)}</pre>
        </details>
      </li>
    )
  }
  if (event.type === 'tool_result') return <li className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{summarizeResult(event.name, event.result)}</li>
  if (event.type === 'filed') return <li className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Filed claim {event.claim_id}</li>
  if (event.type === 'error') return <li className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{event.message}</li>
  return null
}

function summarizeResult(name: string, result: unknown): string {
  if (!result || typeof result !== 'object') return `${name} returned a result.`
  const data = result as Record<string, unknown>
  if (typeof data.error === 'string') return `${name}: ${data.error}`
  if (name === 'lookup_policy') return `Policy verified: ${String(data.policy_no ?? 'details returned')}.`
  if (name === 'list_garages') {
    const garages = data.garages
    return `Garage lookup returned ${Array.isArray(garages) ? garages.length : 0} option(s).`
  }
  if (name === 'preview_claim') return `Preview calculated: ${String(data.status ?? 'result returned')}.`
  if (name === 'file_claim') return data.filed === true ? 'Claim filing completed.' : 'Filing was not completed.'
  return `${name} returned a result.`
}