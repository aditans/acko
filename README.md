# ClaimDesk

A motor-claims workspace in three parts: a customer app for filing and tracking a claim on the worst day of the month; an ops desk where claims triage themselves — a pure TypeScript rules engine (depreciation, document checks, risk flags, R1–R8 triage, SLA job) decides, and the humans confirm; and an automation console that shows every machine-written message in one feed. Every decision the engine makes is written to the audit trail in one plain-language line, e.g. *"R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track"*.

## Run it (3 commands or fewer)

Requires Node 20+. The backend seeds its own SQLite database from the kit data on first boot — no migration or setup step.

```bash
npm run install:all   # installs backend + both frontends
npm run dev           # api on :8000, customer app on :3000, ops desk on :3001
```

Then open **http://localhost:3000** (customer), **http://localhost:3001** (ops) and **http://localhost:3002** (automation console).

Useful extras: `npm test` (105 backend tests), `python 2-student-kit/check_practice.py http://localhost:8000` (the kit's practice scorer).

## Architecture diagram

```mermaid
flowchart LR
    subgraph Frontends["React + Vite + TypeScript"]
        CUST["Customer app<br/>file wizard + tracker<br/>:3000"]
        OPS["Ops desk<br/>queue + claim detail<br/>:3001"]
        CONSOLE["Automation console<br/>B4 outbox feed + Run SLA<br/>:3002"]
    end
    subgraph Backend["Express API (:8000)"]
        ROUTES["routes/ (zod validation)"]
        REPO["repo.ts (all SQL + audited writes)"]
        ENGINE["engine/ (pure TypeScript, zero LLM)<br/>depreciation · documents · payout · flags<br/>triage R1-R8 · notifications · SLA"]
    end
    DB[("SQLite<br/>better-sqlite3<br/>9 tables, seed-on-boot")]

    CUST -- "fetch /api" --> ROUTES
    OPS -- "fetch /api" --> ROUTES
    CONSOLE -- "fetch /api" --> ROUTES
    ROUTES --> REPO
    REPO -- "reads passed in,<br/>decisions applied" --> ENGINE
    REPO --> DB
```

| Part | Port | What it is |
|---|---|---|
| Customer app | 3000 | 5-step filing wizard (policy → incident → garage → docs/estimate → review), claim tracker with timeline, "Still needed from you" document buttons, NCB Continue/Withdraw |
| Ops app | 3001 | Filterable queue with stat chips and SLA-age badges, claim detail with declarations checklist, engine-decision card, audited status changes, Run-SLA button |
| Automation console | 3002 | The desk-wide B4 outbox: every message the engine and the SLA job wrote, rendered as sentences with recipients and payloads; Run-SLA trigger; strips claims in REJECT_RECOMMENDED where the customer deliberately hasn't been told yet |
| Backend API | 8000 | Express + zod; all business rules live in `backend/src/engine/` (pure functions, DB reads passed in — the same `evaluateNewClaim()` runs on filing, on R6-continue, and in tests) |
| SQLite | — | `backend/data/claims.db`, seeded from `backend/seed/*.json` on first boot; `POST /api/admin/reset` restores the exact seed data any time. The file is durable — every claim, event and notification survives restarts; only new activity or the reset ever changes it |

## API documentation

Base URL: `http://localhost:8000` — all endpoints are under `/api`. All timestamps are **IST strings without a timezone suffix** (`YYYY-MM-DDTHH:mm:ss`), all money is integer rupees. Errors are always `{"error": {"code": "...", "message": "..."}}` with 400/404/409.

### GET /api/health
What it does: liveness probe.
Response: `{"status": "healthy", "services": {}}`

### POST /api/admin/reset
What it does: wipes everything and restores the database to exactly the kit's seed data (13 claims). Safe to call any time.
Response: `{"ok": true}`

### POST /api/claims — *the filing contract*
What it does: files a claim and runs the Level 2 engine end to end — payout math (M-2–M-5), document check (B1), risk flags (B2), triage (B3, first match wins), outbox notifications (B4). The claim, its flags, the `FILED` + `TRIAGED` events and the notifications are written in one transaction.

Request body:
```json
{
  "claim_id": "PC-1",                 // optional: generated (CL-0117…) when the customer app omits it
  "policy_no": "MP-1006",
  "claim_type": "accident",           // accident | theft | flood | glass
  "incident_date": "2026-12-01",      // YYYY-MM-DD
  "reported_at": "2026-12-01T20:00:00", // optional: server stamps IST now when omitted
  "garage_id": "G-01",
  "description": "Reversed into a pole; rear bumper cracked.",
  "declarations": {
    "driver_had_valid_licence": true,
    "alcohol_involved": false,
    "commercial_use": false,
    "cause": "collision"
  },
  "documents_submitted": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
  "estimate": [
    { "item": "Rear bumper", "part_type": "plastic", "amount_inr": 7000 },
    { "item": "Paint", "part_type": "paint", "amount_inr": 3000 },
    { "item": "Labour", "part_type": "labour", "amount_inr": 2000 }
  ]
}
```
`part_type` ∈ `plastic | rubber | fibreglass | glass | paint | labour | metal | total`.

Response (201) — the engine's decision:
```json
{
  "claim_id": "PC-1",
  "status": "FAST_TRACK_APPROVED",
  "flags": [],
  "estimated_payable_inr": 6750,
  "missing_documents": [],
  "notifications": ["ACK", "APPROVED"]
}
```
Statuses: `FAST_TRACK_APPROVED · APPROVED · SETTLED · MANUAL_REVIEW · SENIOR_REVIEW · DOCS_PENDING · CUSTOMER_CONFIRMATION_PENDING · REJECT_RECOMMENDED · REJECTED · AUTO_CLOSED · WITHDRAWN`. Flags: `POLICY_INACTIVE · EXCLUSION · EARLY_CLAIM · LATE_INTIMATION · DUPLICATE_SUSPECTED · TOTAL_LOSS_CANDIDATE · HIGH_VALUE · ZERO_DEP_EXHAUSTED · NCB_ADVISORY`.

Example (real): the body above returns exactly the response above — plastic 50% + paint 25% + labour 0%, minus the ₹1,000 deductible, payout ₹6,750 ≤ ₹25,000 at a network garage → R7 fast track. A filing with the same facts but `cause: "mechanical_breakdown"` returns `REJECT_RECOMMENDED`, `flags: ["EXCLUSION"]`, `estimated_payable_inr: 0`.

### POST /api/admin/run-sla — *the SLA contract*
What it does: runs the B5 SLA job over every `DOCS_PENDING / MANUAL_REVIEW / SENIOR_REVIEW` claim. S1 sends document reminders every ≥72h (max 3, never touching `status_updated_at`), S2 auto-closes after 15 days with 3 reminders, S3 raises a breach alert to the ops lead after 48h in review. Everything it does is written to the audit trail.
Request body: `{"now": "2026-12-12T18:00:00"}` — `now` optional (server stamps IST); the judging script always sends it.
Response: `{"actions": [{"claim_id": "CL-0111", "action": "REMINDER_SENT"}, {"claim_id": "CL-0113", "action": "AUTO_CLOSED"}, {"claim_id": "CL-0115", "action": "SLA_BREACH"}]}` — that is the real output on the freshly-reset seed data at 18:00.

### GET /api/notifications — the desk-wide outbox feed
What it does: every B4 notification in the outbox, newest first, joined with the holder's first name and the claim's current status. Read-only; the seed claims carry no notifications, so on a fresh reset it is empty and fills as claims are filed and the SLA job runs. The automation console (:3002) renders this feed.
Response:
```json
{
  "notifications": [
    { "id": 42, "claim_id": "CL-0115", "to_role": "ops_lead", "template": "SLA_BREACH",
      "payload": "{\"claim_id\":\"CL-0115\",\"status\":\"MANUAL_REVIEW\"}",
      "created_at": "2026-12-12T18:00:00", "holder_first_name": "Sneha", "claim_status": "MANUAL_REVIEW" },
    { "id": 41, "claim_id": "CL-0113", "to_role": "customer", "template": "AUTO_CLOSED",
      "payload": "{\"claim_id\":\"CL-0113\"}", "created_at": "2026-12-12T18:00:00",
      "holder_first_name": "Sameer", "claim_status": "AUTO_CLOSED" },
    { "id": 40, "claim_id": "CL-0111", "to_role": "customer", "template": "REMINDER",
      "payload": "{\"claim_id\":\"CL-0111\",\"reminders_sent\":2}", "created_at": "2026-12-12T18:00:00",
      "holder_first_name": "Ayesha", "claim_status": "DOCS_PENDING" }
  ]
}
```
Payloads by template: `DOCS_MISSING {missing_documents}` · `APPROVED {amount_inr}` · `NCB_ADVISORY {payout_inr, ncb_at_stake_inr}` · `REMINDER {reminders_sent}` · `SLA_BREACH {status}` · `REJECTED {claim_id, duplicate_of?}` · `DUPLICATE_RESOLUTION {claim_id, duplicate_of}` (to the ops lead). REJECT_RECOMMENDED writes nothing — B4 requires a human to confirm a rejection before the customer is told, which is exactly what this feed makes auditable.

### GET /api/claims — ops queue
What it does: lists claims for the ops desk; filtering and sorting happen in SQL.
Query params: `status` (single or comma group, e.g. `REJECTED,AUTO_CLOSED,WITHDRAWN`), `claim_type`, `flag`, `q` (free text over claim id / reg no / holder / policy no), `sort` (`status_updated_at` | `claim_id` | `incident_date` | `estimated_payable_inr`), `order` (`asc`|`desc`), `limit`.
Response: `{"claims": [{claim_id, policy_no, claim_type, incident_date, reported_at, garage_id, description, declarations, status, status_updated_at, reminders_sent, last_reminder_at, approved_amount_inr, estimated_payable_inr, ncb_decision, holder_first_name, reg_no, make_model, garage_name, garage_network, flags}]}`

### GET /api/claims/summary
What it does: queue-wide counts for the stat chips — independent of any filters.
Response: `{"needs_action": 2, "docs_pending": 4, "closed": 1, "approved": 6, "total": 13}`

### GET /api/claims/:claimId — claim detail
What it does: everything both apps render about one claim.
Response: the queue fields plus `policy` (with IDV, zero-dep, NCB %, base OD premium), `garage`, `documents`, `estimate` lines, `flags`, `events` (audit trail: `{at, actor: customer|ops|system, type, detail}`), `notifications` (the outbox), and `engine_decision` — the engine's latest one-line reason, e.g. `{"reason": "R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track", "at": "2026-12-12T12:56:19"}` (null on seed claims, which predate the engine).

### PATCH /api/claims/:claimId/status — audited status change
What it does: ops changes a status. Writes a `STATUS_CHANGED` event with actor/note; confirming a `REJECTED` status is the step that unlocks the customer notification (the engine only ever *recommends* rejection). When the claim duplicates an approved claim (same policy, incident within 3 days), that message tells the customer which claim covers the incident. Approving a claim also prepares the rejection of its live duplicate siblings: each moves to `REJECT_RECOMMENDED` with a `D1` engine line naming the approved claim plus an ops-lead `DUPLICATE_RESOLUTION` notification — the customer still hears nothing until a human confirms.
Request body: `{"status": "APPROVED", "note": "Verified garage estimate"}` — `note` optional (a note with no status change goes through the notes endpoint instead).
Response: the refreshed claim detail.

### POST /api/claims/:claimId/notes
What it does: adds an ops note to the audit trail without touching the status.
Request body: `{"note": "Called customer, FIR copy on the way"}`
Response (201): the refreshed claim detail.

### POST /api/claims/:claimId/ncb-decision — the R6 follow-through
What it does: records the customer's answer to a No-Claim Bonus advisory (only valid while the claim is `CUSTOMER_CONFIRMATION_PENDING` and undecided). `DECLINED` withdraws the claim (NCB stays intact). `CONTINUE` re-runs triage with the advisory acknowledged — the same facts then decide normally (e.g. a ₹3,300 claim at a network garage becomes `FAST_TRACK_APPROVED`).
Request body: `{"decision": "CONTINUE"}` — `CONTINUE` | `DECLINED`.
Response: the refreshed claim detail (`status: "FAST_TRACK_APPROVED"`, `ncb_decision: "CONTINUE"`).
Errors: 404 unknown claim; 409 `NCB_NOT_PENDING` / `NCB_ALREADY_DECIDED`.

### POST /api/claims/:claimId/documents — the R3 follow-through
What it does: the customer's answer to a document request (the track page's "I've sent this" button). Records the newly provided documents, then re-runs triage on the claim's own facts — completing the documents can move the claim down the ladder on its own (R7 fast track, or the R6 NCB advisory the missing documents were blocking). A partial submission keeps the claim `DOCS_PENDING` and never moves `status_updated_at` (the SLA clock only advances on a status change); re-sending a document the claim already has is a no-op.
Request body: `{"documents": ["REPAIR_ESTIMATE", "PHOTOS"]}` — any kit document type (`RC · DRIVING_LICENCE · REPAIR_ESTIMATE · PHOTOS · FIR · BOTH_KEYS`; the accepted list is derived from the engine's required-documents table).
Response: the refreshed claim detail — e.g. the last missing document lands and the claim returns `status: "FAST_TRACK_APPROVED"` with the `APPROVED` notification already in the outbox.
Errors: 400 `INVALID_DOCUMENTS` (non-kit type or empty list); 404 unknown claim; 409 `DOCS_NOT_PENDING` (the claim has moved past its document request).

### GET /api/policies/lookup?policy_no=MP-1001&reg_no=ka-01-ab-1234
What it does: identifies a policy by number + registration (case-insensitive reg) — step 1 of the customer wizard.
Response: the policy (holder, vehicle, IDV, period, zero-dep add-on, NCB %, base OD premium). 404 if the registration doesn't match, 400 if a param is missing.

### GET /api/garages
What it does: the garage directory with network flags (cashless vs reimbursement).
Response: `{"garages": [{"garage_id": "G-01", "name": "…", "city": "…", "network": true}]}`

## Level 3 option chosen: 3B (reviewer copilot) — *not built; gated*

The competition gates Level 3 on the product owner's go-ahead after Levels 1–2 check out; that confirmation hasn't arrived, so no agent code ships. The chosen option if it is green-lit: **3B, the reviewer copilot for ops** — for `MANUAL_REVIEW`/`SENIOR_REVIEW` claims it would investigate only through exposed tools (policy, claim history, payout recompute, flags), recommend a decision with clause references, and draft the customer message, with a human approving every outcome; every tool call would stream to the UI and every write would go through the same audited paths (actor `agent`). Rationale in `DECISION_LOG.md`; spec in `plan.md` §7.

## What's done, what isn't

- [x] **Level 1** — customer app (wizard, tracker, timeline, document resend buttons, NCB decision, payout estimates) and ops desk (filterable queue, claim detail with declarations checklist and engine-decision card, audited status changes, Run-SLA button, reset), plus the automation console (desk-wide B4 outbox feed, Run-SLA trigger, the human-confirm-before-rejecting strip). 105 backend tests green.
- [x] **Level 2** — the full rules engine: payout math (depreciation buckets, zero-dep 2-claim limit, deductible, IDV clamp, theft/total-loss = IDV − ₹1,000), B1 documents, B2 flags, R1–R8 triage, B4 outbox, B5 SLA job, R6 customer follow-through. `python3 check_practice.py http://localhost:8000` → **7/7**:

```
PC-1   PASS
PC-2   PASS
PC-3   PASS
PC-4   PASS
PC-5   PASS
PC-6   PASS
PC-7   PASS

run-sla answered with 3 action(s). Check them against the SLA rules yourself.

PRACTICE: 7/7 claims match
```

- [ ] **Level 3** — not built (gated on the PO's go-ahead, per the brief; option 3B chosen if it arrives).

## Deployment

The laptop is the primary judged environment — everything above runs locally with the two commands. The repo also carries a ready-to-execute Render recipe (backend as a Web Service on `node dist/app.js` with seed-on-boot SQLite, both frontends as Static Sites with SPA redirects, `VITE_API_URL` + `CORS_ORIGINS` wired); live URLs will be added here if it is deployed before the freeze.

## Repo tour

`backend/src/engine/` (the rules, pure and unit-tested) · `backend/src/repo.ts` (every SQL write, all audited) · `backend/src/routes/` (zod-validated endpoints) · `frontend/customer` · `frontend/ops` · `frontend/console` (the automation console) · `RULES_NOTES.md` (the engine spec, boundaries and rule text) · `DECISION_LOG.md` (every real choice, timed, with reasons) · `PRODUCT_NOTE.md` · `plan.md` (the build plan) · `2-student-kit/` (the competition kit, untouched).
