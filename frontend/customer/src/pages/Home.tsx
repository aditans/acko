import { Link } from 'react-router-dom'
import { recentClaims } from '../lib/api'
import { Card } from '../components/ui'

export function Home() {
  const recents = recentClaims()

  return (
    <div className="mx-auto max-w-xl">
      <div className="rounded-3xl bg-gradient-to-br from-sky-600 to-sky-800 p-8 text-white shadow-lg">
        <h1 className="text-2xl font-bold sm:text-3xl">Had an accident? Take a breath.</h1>
        <p className="mt-2 text-sm text-sky-100 sm:text-base">
          Filing a claim takes about two minutes. We will tell you exactly what is needed, and keep you updated at every step.
        </p>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <Link to="/file" className="group">
          <Card className="h-full transition group-hover:border-sky-300 group-hover:shadow-md">
            <p className="text-lg font-semibold text-slate-900">File a claim</p>
            <p className="mt-1 text-sm text-slate-500">Policy number and registration handy — that is all you need to start.</p>
            <p className="mt-4 text-sm font-semibold text-sky-700 group-hover:underline">Start now →</p>
          </Card>
        </Link>
        <Link to="/track" className="group">
          <Card className="h-full transition group-hover:border-sky-300 group-hover:shadow-md">
            <p className="text-lg font-semibold text-slate-900">Track a claim</p>
            <p className="mt-1 text-sm text-slate-500">See where your claim stands and what happens next.</p>
            <p className="mt-4 text-sm font-semibold text-sky-700 group-hover:underline">Check status →</p>
          </Card>
        </Link>
        <Link to="/assistant" className="group sm:col-span-2">
          <Card className="flex items-center justify-between gap-4 transition group-hover:border-sky-300 group-hover:shadow-md">
            <div>
              <p className="text-base font-semibold text-slate-900">Claim by conversation</p>
              <p className="mt-1 text-sm text-slate-500">A natural-language filing assistant is planned after evaluation.</p>
            </div>
            <span className="shrink-0 text-sm font-semibold text-sky-700 group-hover:underline">Preview stub →</span>
          </Card>
        </Link>
      </div>

      {recents.length > 0 && (
        <div className="mt-8">
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">Your recent claims on this device</h2>
          <div className="mt-3 space-y-2">
            {recents.map((r) => (
              <RecentChip key={r.claim_id} claimId={r.claim_id} />
            ))}
          </div>
        </div>
      )}

      <div className="mt-10 grid gap-3 text-xs text-slate-500 sm:grid-cols-3">
        <p className="rounded-xl bg-slate-50 px-3 py-2.5">Cashless repairs at network garages</p>
        <p className="rounded-xl bg-slate-50 px-3 py-2.5">Every decision explained, in plain words</p>
        <p className="rounded-xl bg-slate-50 px-3 py-2.5">A human reviews every payout</p>
      </div>
    </div>
  )
}

function RecentChip({ claimId }: { claimId: string }) {
  return (
    <Link
      to={`/track/${claimId}`}
      className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm transition hover:border-sky-300"
    >
      <span className="font-mono text-sm font-semibold text-slate-800">{claimId}</span>
      <span className="text-xs text-sky-700 font-medium">View status →</span>
    </Link>
  )
}
