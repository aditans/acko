import { useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { api } from './lib/api'
import { Queue } from './pages/Queue'
import { ClaimDetailPage } from './pages/ClaimDetailPage'

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <Link to="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">C</span>
              <div>
                <span className="block text-base leading-4 font-bold tracking-tight">ClaimDesk</span>
                <span className="text-[11px] font-medium text-slate-400">ops desk</span>
              </div>
            </Link>
            <ResetButton />
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">
          <Routes>
            <Route path="/" element={<Queue />} />
            <Route path="/claims/:claimId" element={<ClaimDetailPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  )
}

function ResetButton() {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  async function doReset() {
    setBusy(true)
    try {
      await api.resetDemoData()
      window.location.href = '/'
    } catch {
      setBusy(false)
      setConfirming(false)
    }
  }

  if (!confirming) {
    return (
      <button
        className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
        onClick={() => setConfirming(true)}
        title="Restore the database to the exact seed data"
      >
        Reset demo data
      </button>
    )
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-slate-500">Back to seed data?</span>
      <button className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800" disabled={busy} onClick={doReset}>
        {busy ? 'Resetting…' : 'Yes, reset'}
      </button>
      <button className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600" onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </div>
  )
}
