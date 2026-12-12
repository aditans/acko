import type { ReactNode } from 'react'
import { FLAG_META, STATUS_LABELS, STATUS_TONES } from '../lib/opsMeta'

const TONES: Record<string, string> = {
  good: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  info: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  warn: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  bad: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  neutral: 'bg-slate-100 text-slate-600 ring-slate-500/20',
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${TONES[STATUS_TONES[status] ?? 'neutral']}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  )
}

export function FlagChip({ flag }: { flag: string }) {
  const meta = FLAG_META[flag]
  const tone = meta?.tone ?? 'slate'
  const classes = {
    red: 'bg-rose-50 text-rose-700 ring-rose-600/20',
    amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    slate: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  }[tone]
  return (
    <span title={meta?.explanation ?? flag} className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${classes}`}>
      {meta?.label ?? flag}
    </span>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>{children}</div>
}

export function Banner({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  const classes = tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-sky-200 bg-sky-50 text-sky-800'
  return <div className={`rounded-xl border px-4 py-3 text-sm ${classes}`}>{children}</div>
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-600" />
      {label}
    </div>
  )
}

export const inputClasses =
  'block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 shadow-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/30'

export function ActorBadge({ actor }: { actor: string }) {
  const map: Record<string, { label: string; classes: string }> = {
    customer: { label: 'Customer', classes: 'bg-violet-50 text-violet-700 ring-violet-600/20' },
    ops: { label: 'Ops', classes: 'bg-sky-50 text-sky-700 ring-sky-600/20' },
    system: { label: 'System', classes: 'bg-slate-100 text-slate-600 ring-slate-500/20' },
    agent: { label: 'Agent', classes: 'bg-teal-50 text-teal-700 ring-teal-600/20' },
  }
  const meta = map[actor] ?? { label: actor, classes: map.system.classes }
  return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ring-1 ring-inset ${meta.classes}`}>{meta.label}</span>
}
