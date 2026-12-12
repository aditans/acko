const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—'
  return inr.format(amount)
}

export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Parse IST stamps without a suffix as local wall-clock (ops and server share IST for this build). */
export function formatDateTime(stamp: string): string {
  return new Date(stamp).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
}

/** Hours elapsed since an IST stamp (no suffix) — compared against server-side SLA clocks. */
export function hoursSince(stamp: string): number {
  return (Date.now() - new Date(stamp).getTime()) / 36e5
}

export function ageLabel(stamp: string): string {
  const hours = hoursSince(stamp)
  if (hours < 1) return 'just now'
  if (hours < 48) return `${Math.floor(hours)}h`
  return `${Math.floor(hours / 24)}d`
}
