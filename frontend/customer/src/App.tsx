import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { Home } from './pages/Home'
import { FileClaim } from './pages/FileClaim'
import { ClaimAssistantStub } from './pages/ClaimAssistantStub'
import { Track } from './pages/Track'
import { TrackDetail } from './pages/TrackDetail'

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4">
            <Link to="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-700 text-sm font-bold text-white">C</span>
              <span className="text-lg font-bold tracking-tight">ClaimDesk</span>
            </Link>
            <nav className="flex items-center gap-1 text-sm font-medium">
              <Link to="/file" className="rounded-lg px-3 py-1.5 text-slate-600 transition hover:bg-slate-100">
                File a claim
              </Link>
              <Link to="/track" className="rounded-lg px-3 py-1.5 text-slate-600 transition hover:bg-slate-100">
                Track
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-3xl px-4 py-8">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/file" element={<FileClaim />} />
            <Route path="/assistant" element={<ClaimAssistantStub />} />
            <Route path="/track" element={<Track />} />
            <Route path="/track/:claimId" element={<TrackDetail />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-400">
          ClaimDesk · motor claims that respect your worst days
        </footer>
      </div>
    </BrowserRouter>
  )
}
