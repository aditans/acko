import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type NotificationRow, type QueueClaim } from './lib/api'
import { formatDateTime, formatINR } from './lib/format'

/** Where the ops desk lives — every claim link goes there. */
const OPS_URL: string = import.meta.env.VITE_OPS_URL ?? 'http://localhost:3001'

/** Display copy per B4 template. The backend is authoritative; this only drives copy and colors. */
const TEMPLATE_META: Record<string, { label: string; tone: string }> = {
  ACK: { label: 'Acknowledgement', tone: 'bg-sky-100 text-sky-800' },
  DOCS_MISSING: { label: 'Documents missing', tone: 'bg-amber-100 text-amber-800' },
  APPROVED: { label: 'Approved', tone: 'bg-emerald-100 text-emerald-800' },
  NCB_ADVISORY: { label: 'NCB advisory', tone: 'bg-amber-100 text-amber-800' },
  REJECTED: { label: 'Rejection confirmed', tone: 'bg-rose-100 text-rose-800' },
  REMINDER: { label: 'Document reminder', tone: 'bg-amber-100 text-amber-800' },
  AUTO_CLOSED: { label: 'Auto-closed', tone: 'bg-rose-100 text-rose-800' },
  SLA_BREACH: { label: 'Review breach', tone: 'bg-rose-100 text-rose-800' },
  DUPLICATE_RESOLUTION: { label: 'Duplicate resolution', tone: 'bg-amber-100 text-amber-800' },
}

function parsePayload(row: NotificationRow): Record<string, unknown> {
  try {
    return JSON.parse(row.payload) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** One plain sentence per template — what the recipient was actually told. */
function sentence(row: NotificationRow): string {
  const p = parsePayload(row)
  switch (row.template) {
    case 'ACK':
      return 'Claim received — acknowledgement sent.'
    case 'DOCS_MISSING':
      return `Documents still needed: ${((p.missing_documents as string[]) ?? []).join(', ')}`
    case 'APPROVED':
      return `Approved — payout ${formatINR(Number(p.amount_inr))}.`
    case 'NCB_ADVISORY':
      return `Advisory sent — this claim would pay ${formatINR(Number(p.payout_inr))}, but the No-Claim Bonus is worth ${formatINR(Number(p.ncb_at_stake_inr))}.`
    case 'REJECTED':
      return typeof p.duplicate_of === 'string'
        ? `Rejection confirmed by a human — customer told it duplicates approved claim ${p.duplicate_of}.`
        : 'Rejection confirmed by a human — customer informed.'
    case 'REMINDER':
      return `Reminder ${Number(p.reminders_sent)} of 3 sent — documents still missing.`
    case 'AUTO_CLOSED':
      return 'Claim closed automatically — required documents not received in time.'
    case 'SLA_BREACH':
      return `Review overdue — this claim has sat in ${String(p.status).replaceAll('_', ' ').toLowerCase()} for more than 48 hours.`
    case 'DUPLICATE_RESOLUTION':
      return `Duplicate of approved claim ${String(p.duplicate_of)} — rejection prepared, waiting on a human's confirmation.`
    default:
      return row.payload
  }
}

/**
 * The automation console: the desk-wide view of the B4 outbox — every message the
 * rules engine and the SLA job have written, plus the Run-SLA trigger so the
 * sweep can be watched live. Read-only apart from the SLA job (which is audited).
 */
export default function App() {
  const [feed, setFeed] = useState<NotificationRow[] | null>(null)
  const [rejects, setRejects] = useState<QueueClaim[]>([])
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [sweepMsg, setSweepMsg] = useState<string | null>(null)
  const [template, setTemplate] = useState('ALL')
  const [recipient, setRecipient] = useState('ALL')
  const [search, setSearch] = useState('')

  const load = useCallback(() => {
    api
      .notificationFeed()
      .then((r) => setFeed(r.notifications))
      .catch(() => setError('Could not load the outbox — is the backend running on :8000?'))
    api.rejectRecommended().then((r) => setRejects(r.claims)).catch(() => {})
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function runSla() {
    setRunning(true)
    setSweepMsg(null)
    try {
      const res = await api.runSla()
      const verb: Record<string, string> = { REMINDER_SENT: 'reminded', AUTO_CLOSED: 'auto-closed', SLA_BREACH: 'breach alert' }
      setSweepMsg(
        res.actions.length === 0
          ? 'SLA sweep: nothing due — no reminders, closes, or breaches.'
          : `SLA sweep: ${res.actions.map((a) => `${a.claim_id} ${verb[a.action] ?? a.action.toLowerCase()}`).join(', ')}.`,
      )
      load()
    } catch {
      setSweepMsg('SLA sweep failed — is the backend running on :8000?')
    } finally {
      setRunning(false)
    }
  }

  const filtered = useMemo(() => {
    if (!feed) return null
    const q = search.trim().toLowerCase()
    return feed.filter(
      (n) =>
        (template === 'ALL' || n.template === template) &&
        (recipient === 'ALL' || n.to_role === recipient) &&
        (q === '' || n.holder_first_name.toLowerCase().includes(q) || n.claim_id.toLowerCase().includes(q)),
    )
  }, [feed, template, recipient, search])

  const customerCount = feed?.filter((n) => n.to_role === 'customer').length ?? 0
  const opsCount = feed?.filter((n) => n.to_role === 'ops_lead').length ?? 0

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">C</span>
              <h1 className="text-lg font-bold">Automation console</h1>
            </div>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Every message the claims system has written to the outbox — the record of what customers and the ops
              lead were told, and when (B4).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={runSla}
              disabled={running || feed === null}
              className="rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-800 disabled:opacity-50"
            >
              {running ? 'Running…' : 'Run SLA job'}
            </button>
            <a
              href={OPS_URL}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Open ops desk ↗
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        {error && <Banner tone="error">{error}</Banner>}
        {sweepMsg && <Banner tone="info">{sweepMsg}</Banner>}

        {rejects.length > 0 && (
          <section className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4">
            <h2 className="text-sm font-bold text-rose-900">Waiting on a human before the customer is told</h2>
            <p className="mt-1 text-sm text-rose-900/70">
              B4 sends nothing on a recommended rejection — a person must confirm it first. These claims are in
              REJECT_RECOMMENDED with no customer message:
            </p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {rejects.map((c) => (
                <li key={c.claim_id}>
                  <a
                    href={`${OPS_URL}/claims/${c.claim_id}`}
                    className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-rose-800 ring-1 ring-rose-200 transition hover:bg-rose-100"
                  >
                    {c.claim_id} · {c.holder_first_name} · {c.reg_no}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="grid grid-cols-3 gap-3">
          <Stat label="Customer messages" value={customerCount} />
          <Stat label="Ops-lead alerts" value={opsCount} />
          <Stat label="Total in outbox" value={feed?.length ?? 0} />
        </section>

        <section className="flex flex-wrap gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search holder or claim…"
            className="w-56 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
          />
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">All templates</option>
            {Object.keys(TEMPLATE_META).map((t) => (
              <option key={t} value={t}>
                {TEMPLATE_META[t].label}
              </option>
            ))}
          </select>
          <select
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">All recipients</option>
            <option value="customer">Customer</option>
            <option value="ops_lead">Ops lead</option>
          </select>
        </section>

        {filtered === null ? (
          <p className="text-sm text-slate-500">Loading the outbox…</p>
        ) : filtered.length === 0 ? (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="font-semibold text-slate-700">Nothing in the outbox yet</p>
            <p className="mt-1 text-sm text-slate-500">
              The seed claims carry no notifications. File a claim in the customer app, or run the SLA job above —
              every message the system writes will appear here instantly.
            </p>
          </section>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Sent</th>
                  <th className="px-4 py-3">To</th>
                  <th className="px-4 py-3">Message</th>
                  <th className="px-4 py-3">Claim</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((n) => (
                  <tr key={n.id} className="border-t border-slate-100 align-top">
                    <td className="px-4 py-3 whitespace-nowrap text-slate-500">{formatDateTime(n.created_at)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          n.to_role === 'customer'
                            ? 'rounded-md bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800'
                            : 'rounded-md bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700'
                        }
                      >
                        {n.to_role === 'customer' ? 'Customer' : 'Ops lead'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`mr-2 rounded-md px-2 py-0.5 text-xs font-semibold ${TEMPLATE_META[n.template]?.tone ?? 'bg-slate-100 text-slate-700'}`}>
                        {TEMPLATE_META[n.template]?.label ?? n.template}
                      </span>
                      <span className="text-slate-700">{sentence(n)}</span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <a href={`${OPS_URL}/claims/${n.claim_id}`} className="font-semibold text-sky-700 hover:underline">
                        {n.claim_id}
                      </a>
                      <span className="block text-xs text-slate-500">{n.holder_first_name}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <p className="text-xs text-slate-400">
          The outbox is the record — nothing is really “sent” (B4). Every row here was written by the rules engine
          or the SLA job, in one audited place.
        </p>
      </main>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs font-medium tracking-wide text-slate-400 uppercase">{label}</p>
      <p className="mt-0.5 text-2xl font-bold text-slate-900">{value}</p>
    </div>
  )
}

function Banner({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  return (
    <p
      className={`rounded-2xl px-4 py-3 text-sm ${
        tone === 'error' ? 'bg-rose-50 text-rose-800 ring-1 ring-rose-200' : 'bg-sky-50 text-sky-900 ring-1 ring-sky-200'
      }`}
    >
      {children}
    </p>
  )
}
