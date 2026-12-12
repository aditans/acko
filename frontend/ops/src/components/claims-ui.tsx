import { Badge } from '@/components/ui/badge'
import { FLAG_META, STATUS_LABELS, STATUS_TONES } from '../lib/opsMeta'

/** Domain widgets on top of shadcn primitives: status + flag rendering for claims. */

const STATUS_VARIANTS: Record<string, 'success' | 'info' | 'warning' | 'destructive' | 'neutral'> = {
  good: 'success',
  info: 'info',
  warn: 'warning',
  bad: 'destructive',
  neutral: 'neutral',
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={STATUS_VARIANTS[STATUS_TONES[status] ?? 'neutral']}>
      {STATUS_LABELS[status] ?? status}
    </Badge>
  )
}

const FLAG_VARIANTS: Record<'red' | 'amber' | 'slate', 'destructive' | 'warning' | 'neutral'> = {
  red: 'destructive',
  amber: 'warning',
  slate: 'neutral',
}

export function FlagChip({ flag }: { flag: string }) {
  const meta = FLAG_META[flag]
  return (
    <Badge variant={FLAG_VARIANTS[meta?.tone ?? 'slate']} title={meta?.explanation ?? flag} className="rounded-md">
      {meta?.label ?? flag}
    </Badge>
  )
}

const ACTOR_VARIANTS: Record<string, 'secondary' | 'info' | 'neutral' | 'success'> = {
  customer: 'secondary',
  ops: 'info',
  system: 'neutral',
  agent: 'success',
}

export function ActorBadge({ actor }: { actor: string }) {
  return (
    <Badge variant={ACTOR_VARIANTS[actor] ?? 'neutral'} className="rounded-md text-[10px] font-bold uppercase tracking-wide">
      {actor}
    </Badge>
  )
}
