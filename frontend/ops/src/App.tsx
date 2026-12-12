import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { Timer } from 'lucide-react'
import { api } from './lib/api'
import { Queue } from './pages/Queue'
import { ClaimDetailPage } from './pages/ClaimDetailPage'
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
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'

/** One readable line per SLA action, e.g. "CL-0111 reminded". */
function slaSummary(actions: { claim_id: string; action: string }[]): string {
  if (actions.length === 0) return 'SLA sweep: nothing due — no reminders, closes, or breaches.'
  const verb: Record<string, string> = { REMINDER_SENT: 'reminded', AUTO_CLOSED: 'auto-closed', SLA_BREACH: 'breach alert' }
  return `SLA sweep: ${actions.map((a) => `${a.claim_id} ${verb[a.action] ?? a.action.toLowerCase()}`).join(', ')}.`
}

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-border bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <Link to="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">C</span>
              <div>
                <span className="block text-base leading-4 font-bold tracking-tight">ClaimDesk</span>
                <span className="text-[11px] font-medium text-muted-foreground">ops desk</span>
              </div>
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                title="Run the SLA job now: document reminders, 15-day auto-closes, and 48h review-breach alerts"
                onClick={() => {
                  api
                    .runSla()
                    .then((res) => {
                      const n = res.actions.length
                      toast.success(slaSummary(res.actions), { duration: n > 0 ? 4000 : 2500 })
                      if (n > 0) window.setTimeout(() => window.location.reload(), 1200)
                    })
                    .catch(() => toast.error('SLA sweep failed — is the backend running?'))
                }}
              >
                <Timer data-slot="icon" /> Run SLA
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" title="Restore the database to the exact seed data">
                    Reset demo data
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Reset to seed data?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Wipes every claim filed today and restores the database to exactly the 13 seed claims. Useful for demos;
                      destructive otherwise.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        api
                          .resetDemoData()
                          .then(() => {
                            toast.success('Database reset to seed data.')
                            window.setTimeout(() => (window.location.href = '/'), 600)
                          })
                          .catch(() => toast.error('Reset failed — is the backend running?'))
                      }}
                    >
                      Yes, reset
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">
          <Routes>
            <Route path="/" element={<Queue />} />
            <Route path="/claims/:claimId" element={<ClaimDetailPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <Toaster position="bottom-right" />
      </div>
    </BrowserRouter>
  )
}
