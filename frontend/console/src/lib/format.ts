const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function formatINR(amount: number): string {
  if (!Number.isFinite(amount)) return '—'
  return inr.format(amount)
}

/** Parse IST stamps without a suffix as local wall-clock (console and server share IST for this build). */
export function formatDateTime(stamp: string): string {
  return new Date(stamp).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
}
