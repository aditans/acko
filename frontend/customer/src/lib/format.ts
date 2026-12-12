const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—'
  return inr.format(amount)
}

/** "2026-11-20" -> "20 Nov 2026" */
export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "2026-12-12T12:02:55" (IST, no suffix) -> "12 Dec 2026, 12:02 PM" */
export function formatDateTime(stamp: string): string {
  return new Date(stamp).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

/** Today in IST as YYYY-MM-DD (the server's clock is the truth; browsers may be anywhere). */
export function todayIst(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  return parts
}
