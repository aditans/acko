import type { ClaimDetail } from '../lib/api'
import { formatDateTime } from '../lib/format'

const ACTOR_LABELS: Record<string, string> = {
  customer: 'You',
  ops: 'Claims team',
  system: 'ClaimDesk',
  agent: 'Assistant',
}

/**
 * The customer timeline: the claim's own facts first (reported_at), then the audited
 * events. Same data the ops desk audits — filtered to what a customer may see
 * (SLA_BREACH is an internal alert to the ops lead, not customer messaging).
 */
export function Timeline({ claim }: { claim: ClaimDetail }) {
  const items: { id: number; at: string; actor: string; title: string; detail: string }[] = [
    { id: 0, at: claim.reported_at, actor: 'customer', title: 'Claim filed', detail: `Reported on ${formatDateTime(claim.reported_at)}` },
    ...claim.events
      .filter((e) => e.type !== 'SLA_BREACH' && e.type !== 'FILED')
      .map((e) => ({ id: e.id, at: e.at, actor: e.actor, title: titleForEvent(e.type, e.detail), detail: e.detail }))
      .sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)

  return (
    <ol className="relative ml-2 border-l border-slate-200">
      {items.map((item, index) => {
        const latest = index === items.length - 1
        return (
          <li key={index} className="relative pb-6 pl-6 last:pb-0">
            <span
              className={`absolute -left-[7px] top-1 h-3.5 w-3.5 rounded-full border-2 border-white ${
                latest ? 'bg-sky-600 ring-4 ring-sky-100' : 'bg-slate-300'
              }`}
            />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className={`text-sm font-semibold ${latest ? 'text-slate-900' : 'text-slate-700'}`}>{item.title}</p>
              <span className="text-xs text-slate-400">{formatDateTime(item.at)}</span>
            </div>
            {item.detail && item.detail !== item.title && (
              <p className="mt-0.5 text-sm text-slate-500">{item.detail}</p>
            )}
            <p className="mt-0.5 text-xs font-medium text-slate-400">{ACTOR_LABELS[item.actor] ?? item.actor}</p>
          </li>
        )
      })}
    </ol>
  )
}

function titleForEvent(type: string, detail: string): string {
  switch (type) {
    case 'FILED':
      return 'Claim filed'
    case 'TRIAGED':
      return 'Automatic assessment'
    case 'NCB_DECISION':
      return 'Your No-Claim Bonus decision'
    case 'DOCS_SUBMITTED':
      return 'You sent a document'
    case 'REMINDER_SENT':
      return 'Document reminder sent'
    case 'AUTO_CLOSED':
      return 'Claim closed automatically'
    case 'STATUS_CHANGED': {
      const arrow = detail.indexOf('->')
      if (arrow > 0) {
        const to = detail.slice(arrow + 2).split('—')[0].trim()
        return `Update: ${to.replaceAll('_', ' ').toLowerCase()}`
      }
      return 'Status updated'
    }
    case 'NOTE_ADDED':
      return 'Note from the claims team'
    default:
      return type.replaceAll('_', ' ').toLowerCase()
  }
}
