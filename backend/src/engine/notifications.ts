/**
 * B4 notifications for a filing outcome — which templates to write to the
 * outbox beyond the ACK that every claim gets. REJECT_RECOMMENDED sends nothing
 * automatically: a human confirms a rejection before the customer is told.
 * Pure.
 */

export interface OutboxNotification {
  template: string
  payload: Record<string, unknown>
}

export interface FilingNotificationContext {
  missingDocuments: string[]
  estimatedPayableInr: number
  ncbAtStakeInr: number
}

export function filingNotifications(status: string, ctx: FilingNotificationContext): OutboxNotification[] {
  switch (status) {
    case 'DOCS_PENDING':
      return [{ template: 'DOCS_MISSING', payload: { missing_documents: ctx.missingDocuments } }]
    case 'FAST_TRACK_APPROVED':
      return [{ template: 'APPROVED', payload: { amount_inr: ctx.estimatedPayableInr } }]
    case 'CUSTOMER_CONFIRMATION_PENDING':
      return [
        {
          template: 'NCB_ADVISORY',
          payload: { payout_inr: ctx.estimatedPayableInr, ncb_at_stake_inr: ctx.ncbAtStakeInr },
        },
      ]
    default:
      // REJECT_RECOMMENDED (never automatic — B4) and the review statuses send nothing beyond ACK.
      return []
  }
}
