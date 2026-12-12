import { Link } from 'react-router-dom'
import { Card } from '../components/ui'

export function ClaimAssistantStub() {
  return (
    <div className="mx-auto max-w-xl">
      <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Level 3A · customer filing</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">Claim filing by conversation</h1>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Describe what happened in your own words. The assistant experience is reserved until after evaluation.
      </p>

      <Card className="mt-6 border-sky-200 bg-sky-50/60">
        <p className="text-sm font-semibold text-slate-900">Not active during evaluation</p>
        <p className="mt-1 text-sm leading-6 text-slate-600">
          No information is being sent or saved here. Use the guided form to file a claim.
        </p>
      </Card>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Link
          to="/file"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-sky-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-sky-800"
        >
          Use guided filing
        </Link>
        <Link
          to="/"
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          Back home
        </Link>
      </div>
    </div>
  )
}