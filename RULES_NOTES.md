# Rules interpretation — engine spec (Level 2)

Read from `context/2-Rules-and-API-Contract.pdf` + PO replies. Every ambiguity resolved here is also in `DECISION_LOG.md`.

## Payout math (Part A)
- **Car age** = full months from `first_registration_date` to `incident_date`. A month counts only when the day-of-month is reached (reg 2024-08-10, incident 2026-08-09 → 23 months, not 24).
- **Metal depreciation buckets** (full months): ≤6 → 0%, 7–12 → 5%, 13–24 → 10%, 25–36 → 15%, 37–48 → 25%, 49–60 → 35%, >60 → 40%.
- **Fixed rates:** plastic/rubber 50%, fibreglass 30%, glass 0%, paint 25%, labour 0%. `total` part type appears only on theft claims (payout comes from IDV, not lines).
- **Zero-dep (M-5):** if `zero_dep_addon` and fewer than 2 approved claims this policy year → skip ALL depreciation. Approved = `FAST_TRACK_APPROVED | APPROVED | SETTLED`, counted by incident_date inside [start_date, end_date] on the same policy.
- **Payout** = clamp(Σ line-after-depreciation − 1000, 0, IDV), rounded to nearest rupee.
- **Theft OR total loss:** payout = IDV − 1000 (M-2: "For theft or total loss, the payout is the IDV minus the deductible"). Estimate lines are ignored for theft; for TOTAL_LOSS_CANDIDATE this replaces the repair math. Isolated in `payout()` as one flagged branch (decision #15).
- **Rounding:** compute per-line with fractions, round the final figure once.

## Boundaries (strict reading)
| Rule | Condition | Boundary |
|---|---|---|
| EARLY_CLAIM | incident − start < 15 days (calendar days) | exactly 15 → not flagged |
| LATE_INTIMATION | date(reported_at) − incident_date > 7 days (calendar dates; time-of-day ignored per "reported_at *date*") | exactly 7 → not flagged |
| DUPLICATE_SUSPECTED | \|Δ incident dates\| ≤ 3 days, same policy, other claim not REJECTED/AUTO_CLOSED | day 3 inclusive |
| TOTAL_LOSS_CANDIDATE | gross estimate > 0.75 × IDV, not theft | exactly 75% → not flagged |
| HIGH_VALUE | estimated payout > ₹1,00,000 | exactly 1L → not flagged |
| ZERO_DEP_EXHAUSTED | zero-dep policy AND 2 approved claims this year | — |
| R6 | payout < NCB at stake (ncb% × base_od_premium, rounded) | equal → no advisory |

## Triage R1–R8 (first match wins)
1. **R1** policy not active on incident date (M-7, inclusive both ends) → `REJECT_RECOMMENDED`, flag `POLICY_INACTIVE`, payout 0, **missing_documents: []**
2. **R2** any exclusion (M-6: no valid licence / alcohol / commercial use / mechanical-electrical breakdown or wear-and-tear via `cause`) → `REJECT_RECOMMENDED`, flag `EXCLUSION`, payout 0, **missing_documents: []**
3. **R3** any required doc missing (B1 lists) → `DOCS_PENDING` + exact missing list
4. **R4** theft OR total-loss candidate OR high-value → `SENIOR_REVIEW`
5. **R5** EARLY_CLAIM / LATE_INTIMATION / DUPLICATE_SUSPECTED → `MANUAL_REVIEW`
6. **R6** NCB at stake > 0 AND payout < NCB at stake → `CUSTOMER_CONFIRMATION_PENDING`, flag `NCB_ADVISORY`
7. **R7** payout ≤ ₹25,000 AND network garage → `FAST_TRACK_APPROVED`
8. **R8** else → `MANUAL_REVIEW`

- Doc check happens **after** R1/R2 only in the sense of rule order: on R1/R2 the response's `missing_documents` is `[]` (PO).
- Flags are **computed on every new claim regardless of which rule fires** (B2 says "computed on every new claim"); they don't change the triage outcome except where a rule reads them. Exception: `NCB_ADVISORY` is set only when **R6 is the firing rule** (flag table: "Set by rule R6").
- Exclusion via `cause`: `mechanical_breakdown` (PC-6). Wear-and-tear has no distinct seed value; treat unknown causes conservatively — only `collision` and known perils are non-exclusionary.
- Estimate lines: one `part_type` per line; unknown part types rejected at validation (400). No GST modelled.

## R6 follow-through (PO-confirmed)
- Customer **declines** → status `WITHDRAWN` (our extension), event logged, no payout.
- Customer **continues** → record `ncb_decision = CONTINUE` + timestamp, re-run triage with R6 skipped (advisory acknowledged). PC-7 then → R7 → `FAST_TRACK_APPROVED` ₹3,300, notification `APPROVED`.

## Notifications (B4) — templates by event
| Event | To | Template |
|---|---|---|
| new claim | customer | ACK |
| DOCS_PENDING | customer | DOCS_MISSING (with list) |
| FAST_TRACK_APPROVED | customer | APPROVED (with amount) |
| CUSTOMER_CONFIRMATION_PENDING | customer | NCB_ADVISORY (payout vs NCB at stake) |
| REJECT_RECOMMENDED | — | **nothing automatic**; human confirms first |
| S1/S2 | customer | REMINDER / AUTO_CLOSED |
| S3 | ops_lead | SLA_BREACH |

`POST /api/claims` response includes notification **template names** in order fired, e.g. `["ACK", "APPROVED"]`.

## SLA job (B5) — evaluated against a passed `now` (IST, no suffix)
- **S1:** DOCS_PENDING, reminders_sent < 3, now − max(last_reminder_at, status_updated_at) ≥ 72h → REMINDER, reminders_sent += 1, last_reminder_at = now. **Reminders never touch status_updated_at** (a reminder is not a status change; seed data confirms the two fields are independent).
- **S2:** DOCS_PENDING, reminders_sent = 3, now − status_updated_at ≥ 15 days → AUTO_CLOSED + notification.
- **S3:** MANUAL_REVIEW or SENIOR_REVIEW, now − status_updated_at > 48h → SLA_BREACH to ops_lead. Fires on **every run while the condition holds** (no once-only qualifier); S1/S2 are idempotent via reminders_sent / status change.

## Lifecycle notes
- REJECT_RECOMMENDED → REJECTED requires an explicit ops action; **that transition** writes the customer notification (B4: human must confirm before the customer is told).
- AUTO_CLOSED can be reopened only by ops (manual status change, audited); triage re-runs on reopen once the engine exists.
- WITHDRAWN (declined R6) is terminal for that claim; filing a new claim is the customer's path back.

## Expected SLA run on seed data at 2026-12-12T18:00 (self-test)
CL-0111 REMINDER_SENT (72h since 12-09 10:00 = 80h) · CL-0113 AUTO_CLOSED (3 reminders, 22 days) · CL-0115 SLA_BREACH (MANUAL_REVIEW, >48h). Nothing for CL-0112 (33h), CL-0114 (11d < 15d), CL-0116 (30h).
