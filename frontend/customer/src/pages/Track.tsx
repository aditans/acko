import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { recentClaims } from '../lib/api'
import { Card, inputClasses } from '../components/ui'

export function Track() {
  const navigate = useNavigate()
  const [claimId, setClaimId] = useState('')
  const recents = recentClaims()

  return (
    <div className="mx-auto max-w-xl">
      <Card>
        <h2 className="text-lg font-bold text-slate-900">Track your claim</h2>
        <p className="mt-1 text-sm text-slate-500">Enter the claim number we gave you when you filed (it starts with “CL-”).</p>
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (claimId.trim()) navigate(`/track/${claimId.trim().toUpperCase()}`)
          }}
        >
          <input className={inputClasses} value={claimId} placeholder="CL-0116" onChange={(e) => setClaimId(e.target.value)} autoComplete="off" />
          <button className="shrink-0 rounded-xl bg-sky-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:bg-slate-300" disabled={!claimId.trim()}>
            Check status
          </button>
        </form>
      </Card>

      {recents.length > 0 && (
        <div className="mt-8">
          <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">Filed on this device</h3>
          <div className="mt-3 space-y-2">
            {recents.map((r) => (
              <Link
                key={r.claim_id}
                to={`/track/${r.claim_id}`}
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm transition hover:border-sky-300"
              >
                <span className="font-mono text-sm font-semibold text-slate-800">{r.claim_id}</span>
                <span className="text-xs font-medium text-sky-700">View →</span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
