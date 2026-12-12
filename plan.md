# ClaimDesk — Build Plan & Model Handoff

**You are taking over an in-progress buildathon project.** Read this file fully before writing any code. It contains the project state, the remaining work in buildable detail, the rules you must not break, and how the human wants to work. Today is **12 Dec 2026 — code freeze at 16:00**. Budget the remaining hours accordingly: Phase 5 (engine) is mandatory and worth 30%, Phase 6 (docs) is mandatory to be scored at all, Phase 7 (agent) is 20% and gated.

---

## 1. What this is

**ClaimDesk** — a car-insurance claims product for the ACKO AI-led Buildathon. Two separate frontend apps + one backend + one SQLite DB:

| Part | Port | Path | Stack |
|---|---|---|---|
| Customer app | **3000** | `frontend/customer` | React 19 + Vite + TS + Tailwind v4 |
| Ops desk | **3001** | `frontend/ops` | Same + **shadcn/ui** (new-york/slate) |
| Backend API | **8000** | `backend` | Express 5 + TS + **better-sqlite3** (plain SQL, no ORM) + zod |

A claim filed on 3000 must appear on 3001 (both talk to 8000). Repo: `github.com/aditans/acko` (**public** — never commit secrets). Branch `main`. The judges read the commit history and the AI session logs: **never squash, rebase, or force-push; commit and push after every work session.**

Scoring: L1 app = 50, L2 automation = 30, L3 agent = 20. A level only counts if the level below works. Judges run hidden claims through the API contract — **hard-coding anything is disqualification-grade**.

## 2. Read-first checklist (in this order)

1. **`RULES_NOTES.md`** (repo root) — the distilled rules: Part A policy math, B1–B5 ops playbook, R1–R8, boundary semantics, notification matrix, lifecycle notes. This is the engine spec; it was derived from the PDFs and validated by hand against all 7 practice claims.
2. **`DECISION_LOG.md`** (repo root) — 38 timestamped entries. Every architectural and rule-interpretation decision, including two PO replies. **You must keep appending to it** (see §9).
3. **`context/1-Problem-Statement.pdf`** and **`context/2-Rules-and-API-Contract.pdf`** — the source of truth. They are PDFs; if your model can't read PDFs, extract with `python -c "from pypdf import PdfReader; ..."` (pypdf is installed) into temp files. `RULES_NOTES.md` is faithful but the PDFs win any conflict — after reading, re-verify any rule you're unsure about against the PDF text.
4. **`chatgpt/ambiguities.md`** and **`chatgpt/more_ambiguities.md`** — edge-case audit. Every open question from it has been resolved in `DECISION_LOG.md` #15–25. Three questions were flagged to email the PO: total-loss payout basis (we follow M-2: IDV − deductible), SLA-breach repeat behavior (we re-alert every run), reminder-vs-timer interaction (reminders never touch `status_updated_at`). If the PO replies, the human will paste it — update the log.
5. **Backend code** (small, read all of it): `backend/src/db.ts` (schema), `seed.ts` (kit seed), `types.ts` (kit shapes), `schemas.ts` (zod), `util/time.ts` (IST), `repo.ts` (all SQL + event/notification writes), `routes/claims.ts`, `routes/admin.ts`, `routes/directory.ts`, `app.ts`. Tests: `src/test/*.test.ts` (24 passing).
6. **Frontends**: `frontend/customer/src` (lib/api.ts, lib/claimMeta.ts, pages/*), `frontend/ops/src` (lib/opsMeta.ts, components/claims-ui.tsx, pages/Queue.tsx, pages/ClaimDetailPage.tsx). Ops uses shadcn (`components.json`, `components/ui/*`).
7. **`2-student-kit/`** — untouched reference: `data/*.json` (policies, garages, seed_claims, practice_claims, practice_expected), `check_practice.py` (the scorer), `02-rules.docx`.

## 3. Non-negotiable constraints

- **API contract field names are sacred**: `POST /api/admin/reset` `{}`; `POST /api/claims` (claim object in `practice_claims.json` shape) → `{"claim_id","status","flags":[...],"estimated_payable_inr","missing_documents":[...],"notifications":[...]}`; `POST /api/admin/run-sla` `{"now":"2026-12-12T18:00:00"}` → `{"actions":[{"claim_id","action":"REMINDER_SENT"|"AUTO_CLOSED"|"SLA_BREACH"}]}`. `flags`/`missing_documents` are compared as sorted sets; payout tolerance ±₹1.
- **All timestamps are IST strings, no timezone suffix** (`YYYY-MM-DDTHH:mm:ss`). Use `backend/src/util/time.ts` `nowIst()`. Date math (LATE_INTIMATION, EARLY_CLAIM) is **calendar-date** based, not elapsed hours.
- **The Level 2 engine is plain TypeScript, zero LLM.** The LLM key exists only for the Level 3 agent and the OpenCode session itself.
- **LLM gateway** (only if/when Level 3 starts): OpenAI-compatible, base URL `https://lpu-hack.ackodev.com/openai`, `Authorization: Bearer <key from env>`, models exactly: `vultr/glm-5.3-flash`, `vultr/glm-5.3`, `vultr/deepseek-v4.1-flash-1017`, `vultr/qwen3.8-27b`, `vultr/qwen3.8-flash-next`. Key lives in an env var, never in code. $20 total budget for everything.
- Engine decisions must be **explainable in one line** (e.g. "R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track") and shown in the UI.
- Data survives restart; `/api/admin/reset` restores exactly the 13 seed claims. DB file `backend/data/claims.db` (gitignored).
- Never rename kit fields; never mutate `2-student-kit/`.
- Windows machine. PowerShell. Use `Get-Date -Format "HH:mm"` for decision-log timestamps. Long-running dev servers: start detached (`Start-Process cmd -ArgumentList '/c','npm --prefix backend run dev > api.log 2>&1' -WindowStyle Hidden`) — foreground shell calls time out and kill children.

## 4. Current state (verified)

Done and pushed (Phase 0–4):
- Scaffold, ports, docker-compose (3 services), Dockerfile (native-module-aware), seed data copied to `backend/seed/`.
- **Data layer**: 8 tables + meta; transactional seed; reset endpoint; persistence-across-reopen test.
- **Level-1 backend**: `POST /api/claims` (files claim, **placeholder triage**: always `MANUAL_REVIEW`, `estimated_payable_inr: 0`, `notifications: ["ACK"]`), queue with filters (`status` supports comma-separated groups, `policy_no`, `claim_type`, `flag`, free-text `q`) + whitelisted sorting, claim detail (policy, garage, docs, estimate, flags, events, notifications), `PATCH /claims/:id/status` (audited; REJECTED transition writes the customer notification), `POST /claims/:id/notes`, `GET /policies/lookup` (policy_no + reg_no, case-insensitive), `GET /garages`, `GET /claims/summary` (whole-queue counts for the stat chips). Customer filings may omit `claim_id` (server generates next CL-####) and `reported_at` (server stamps IST).
- **Customer app**: home, 5-step filing wizard (policy verify → incident → garage w/ cashless badges → docs checklist + estimate lines → review), success page, track page + timeline (renders `claim_events` + implicit "filed" entry from `reported_at`), status explainer cards, "still needed from you" (client-side B1 mirror, display-only), notifications list. Recent claims via localStorage.
- **Ops desk (shadcn)**: queue (summary stat chips = real multi-status filters, search, filters, sort, clickable rows, SLA-aware age chips: amber >24h, red >48h on review statuses), claim detail (declarations as exclusion checklist, docs received/missing, estimate table w/ gross, policy panel, audit trail, outbox), action rail (status picker + note; rejection requires "arm" + AlertDialog confirm; note-only flow), reset-demo-data with confirm, Sonner toasts.
- **24/24 backend tests green** (`npm test` in `backend`). Both frontends build clean (`npm run build` in each).

Known gaps / intentional placeholders:
- No engine yet: `POST /api/claims` result is placeholder; `claim_flags` is only populated by tests; notifications beyond ACK don't fire on filing.
- `ncb_decision` column exists, unused. `DECISION_LOG.md` #31: R6 Continue/Decline ships **with** the engine.
- Customer app uses hand-rolled Tailwind components (not shadcn). Optional parity migration is backlog, not required.
- `PRODUCT_NOTE.md` was due 11:30 and **does not exist yet** — see Phase 6; handle per the brief (late = add a timed decision-log line admitting it; do not pretend otherwise).
- Dev servers may or may not be running on the human's machine right now (3000/3001/8000). Restart recipe is in §10.

## 5. Phase 5 — the Level 2 engine (do this next, ~the whole 30%)

Everything below is already specified and hand-verified; your job is to implement it faithfully as pure functions in `backend/src/engine/` and wire it into filing + a new SLA endpoint. **Gate: `python check_practice.py http://localhost:8000` must print 7/7.**

### 5.1 Files to create
`backend/src/engine/documents.ts` (B1 lists + diff), `depreciation.ts` (M-4 rate tables + car age), `payout.ts` (per-line depreciation, zero-dep, deductible, IDV clamp, theft/total-loss branch), `flags.ts` (B2), `triage.ts` (R1–R8, returns `{status, ruleId, reason}`), `notifications.ts` (B4 templates), `sla.ts` (S1–S3 given `now`), and `index.ts` composing `evaluateNewClaim(claim, policy, priorClaims, garage, now)` → contract response. Pure: DB reads happen in the route/repo layer and get passed in. Unit tests per module + integration test per practice claim.

### 5.2 The math (verified against practice_expected.json)
- **Car age** = full months from `first_registration_date` to `incident_date`; a month counts only when the day-of-month is reached. (2024-08-10 → 2026-08-09 = 23 months.)
- **Metal buckets** (full months): ≤6:0%, 7–12:5%, 13–24:10%, 25–36:15%, 37–48:25%, 49–60:35%, >60:40%. Fixed: plastic/rubber 50%, fibreglass 30%, glass 0%, paint 25%, labour 0%. `total` part type only on theft.
- **Zero-dep**: if `policy.zero_dep_addon` AND approved claims this policy year < 2 → skip all depreciation. Approved = `FAST_TRACK_APPROVED|APPROVED|SETTLED` counted on the **same policy whose incident_date ∈ [start_date, end_date]**. Flag `ZERO_DEP_EXHAUSTED` when zero-dep policy but 2 approved already.
- **Payout** = clamp(Σ line-after-depreciation − 1000, 0, IDV), round once at the end.
- **Theft** payout = IDV − 1000 (lines ignored). **TOTAL_LOSS_CANDIDATE** (not theft, gross > 75% of IDV) also pays **IDV − 1000** per M-2 (decision #15).
- **B1 required docs**: accident: RC, DRIVING_LICENCE, REPAIR_ESTIMATE, PHOTOS · theft: RC, DRIVING_LICENCE, FIR, BOTH_KEYS · flood: RC, PHOTOS, REPAIR_ESTIMATE · glass: RC, PHOTOS, REPAIR_ESTIMATE. Missing = required − submitted.
- **Flags (B2)** computed on every filing regardless of which rule fires, EXCEPT `NCB_ADVISORY` only when R6 is the firing rule (decision #18): EARLY_CLAIM (incident − policy.start < 15 days), LATE_INTIMATION (date(reported_at) − incident_date > 7 days), DUPLICATE_SUSPECTED (another claim on same policy, status ∉ {REJECTED, AUTO_CLOSED, WITHDRAWN}, |Δ incident dates| ≤ 3 days either side), TOTAL_LOSS_CANDIDATE, HIGH_VALUE (payout > 100000), ZERO_DEP_EXHAUSTED, POLICY_INACTIVE (R1), EXCLUSION (R2).
- **Triage R1–R8, first match wins**:
  - R1 policy inactive on incident date (inclusive ends) → `REJECT_RECOMMENDED`, flag POLICY_INACTIVE, payout 0, **missing_documents []**
  - R2 exclusion (declarations: `!driver_had_valid_licence` | `alcohol_involved` | `commercial_use` | cause = `mechanical_breakdown`; treat unknown causes as exclusionary) → `REJECT_RECOMMENDED`, flag EXCLUSION, payout 0, **missing_documents []**
  - R3 missing docs → `DOCS_PENDING` (+ exact list)
  - R4 theft | TOTAL_LOSS_CANDIDATE | HIGH_VALUE → `SENIOR_REVIEW`
  - R5 EARLY_CLAIM | LATE_INTIMATION | DUPLICATE_SUSPECTED → `MANUAL_REVIEW`
  - R6 ncb_at_stake > 0 AND payout < ncb_at_stake → `CUSTOMER_CONFIRMATION_PENDING`, flag NCB_ADVISORY. ncb_at_stake = round(policy.ncb_percent/100 × policy.base_od_premium_inr)
  - R7 payout ≤ 25000 AND garage.network → `FAST_TRACK_APPROVED`
  - R8 else → `MANUAL_REVIEW`
- **Notifications on filing** (outbox rows + template names in the response): always ACK; DOCS_PENDING → DOCS_MISSING; FAST_TRACK_APPROVED → APPROVED; CUSTOMER_CONFIRMATION_PENDING → NCB_ADVISORY; REJECT_RECOMMENDED → **none**.
- **SLA job** `POST /api/admin/run-sla {now}` (also a `runSla(now)` core function + later a cron-ish scheduler or just on-demand + an ops "Run SLA" button): S1 DOCS_PENDING, reminders_sent<3, now − max(last_reminder_at, status_updated_at) ≥ 72h → REMINDER notif, reminders_sent+1, last_reminder_at=now, action REMINDER_SENT. S2 DOCS_PENDING, reminders_sent=3, now − status_updated_at ≥ 15 days → AUTO_CLOSED + notif + action AUTO_CLOSED. S3 MANUAL_REVIEW|SENIOR_REVIEW, now − status_updated_at > 48h → SLA_BREACH notif to ops_lead + action SLA_BREACH (repeats each run). Never touch status_updated_at on reminders.
- **Expected self-test** (fresh reset, now=2026-12-12T18:00): actions exactly CL-0111 REMINDER_SENT, CL-0113 AUTO_CLOSED, CL-0115 SLA_BREACH. If you get more/fewer, your boundary math is wrong.
- **R6 follow-through**: customer "Continue" → record `ncb_decision='CONTINUE'`, `ncb_decision_at`, re-run triage with R6 skipped (PC-7 → FAST_TRACK_APPROVED ₹3,300); "Decline" → `WITHDRAWN` + event. New customer-facing endpoints (e.g. `POST /claims/:id/ncb-decision {decision}`) + buttons on the customer track page (claim Meta already has copy).
- **Surfacing**: store the engine's `{ruleId, reason}` per claim (extend claim_events with type `TRIAGED`, actor `system`, or a column) and render it in ops detail as an "Engine decision" card; customer sees a plain-language payout estimate line on the track page.

### 5.3 Order of work
1. Engine modules + unit tests (use the hand-traced expectations below as test vectors).
2. Wire into `POST /api/claims` (replace placeholder; keep response shape exactly).
3. `POST /api/admin/run-sla` + tests.
4. `check_practice.py` → 7/7 (run against a locally running backend on 8000).
5. R6 Continue/Decline endpoints + customer buttons.
6. Ops "Engine decision" card + customer estimate display + ops Run-SLA button.
7. Reset → file PC-1 in the customer app → watch it fast-track; confirm it shows in the ops queue.

**Hand-traced practice vectors** (fresh reset before each): PC-1 FAST_TRACK_APPROVED [] 6750 [] [ACK, APPROVED] · PC-2 DOCS_PENDING [] 11850 [REPAIR_ESTIMATE] [ACK, DOCS_MISSING] · PC-3 MANUAL_REVIEW [LATE_INTIMATION] 9000 [] [ACK] · PC-4 MANUAL_REVIEW [] 34500 [] [ACK] · PC-5 SENIOR_REVIEW [HIGH_VALUE] 399000 [] [ACK] · PC-6 REJECT_RECOMMENDED [EXCLUSION] 0 [] [ACK] · PC-7 CUSTOMER_CONFIRMATION_PENDING [NCB_ADVISORY] 3300 [] [ACK, NCB_ADVISORY].

## 6. Phase 6 — submission docs (do immediately after 7/7, before polish)

- **`PRODUCT_NOTE.md`** (repo root): one page per `2-student-kit/templates/product-note.docx` — who it's for (customer on their worst day; ops person on claim #200), the bet (claims that explain themselves: every status says what happens next; the engine shows its work), ASCII sketches of both screens, 2–3 assumptions (from the decision log), plan + cuts. **It was due 11:30 — commit it ASAP and add a timed decision-log line acknowledging it's late**; do not edit after commit.
- **`README.md`**: (1) run in ≤3 commands (`npm run install:all`; `npm run dev`; open localhost:3000/3001 — backend seeds itself); (2) architecture diagram (Mermaid: customer 3000, ops 3001 → API 8000 → SQLite; agent + tools if L3); (3) API docs — base URL + every endpoint with method, path, request, response, example; (4) Level 3 option chosen; (5) deployed Render URLs if live.
- `DECISION_LOG.md` final pass (5–8 core lines is what judges want at minimum; we have more — fine).
- Final: `python check_practice.py http://localhost:8000` output pasted into README ("x/7").

## 7. Phase 7 — Level 3 agent (20%; **gated**)

**Do not start until the human confirms the PO's go-ahead** (they must email the PO after checking L1+L2; L3 work without it isn't scored). If no go-ahead by ~14:30, skip and spend the time on polish/QA.

- Option **3A** claim-filing assistant (customer): chat box → parses free text into the structured claim via your own API, asks for what's missing, tells them what happens next. Option **3B** reviewer copilot (ops): for MANUAL_REVIEW/SENIOR_REVIEW claims, investigates with tools (get policy, get history, calc payout, check flags), recommends a decision with clause references, drafts the customer message; human approves/edits/rejects. **Recommendation: 3B** if the engine is done — it showcases the engine, is demo-friendly, and keeps the human firmly in control; 3A if time is short and you want a simpler surface.
- Must-haves (judged): agent acts **only through tools you expose** (never writes the DB directly); every tool call visible in the UI; **never approves money or rejects on its own**; asks/escalates when unsure; answers grounded in tool output (the judges check prompts).
- Implementation shape: tool-loop on the backend (`/api/agent/...`), tools = thin wrappers over existing repo functions, all writes still go through the same audited paths (actor `agent` in claim_events). Stream tool calls to the UI.

## 8. Deployment (Render) — only after 7/7 + docs

Backend = Web Service (root `backend`, build `npm install && npm run build`, start `node dist/app.js`, health `/api/health`). Customer/ops = Static Sites (`npm run build`, publish `dist`, SPA redirect `/* → /index.html`). Set `VITE_API_URL` on both frontends to the backend URL; add CORS allowlist to the backend (`CORS_ORIGINS` env, default allow localhost:3000/3001 + the two Render sites). SQLite seeds on boot (empty policies → seed), so the ephemeral disk is fine. Free tier sleeps after ~15 min idle — set a free cron ping (cron-job.org → `/api/health` every 10 min) during judging hours. Local (laptop) remains the primary judged environment.

## 9. How the human wants to work (they set these rules — follow them)

1. **One phase at a time.** Explain what you're about to do, get their go, then build. They will click through everything and report bugs (they found three real ones in the ops queue already — take their reports seriously and root-cause before patching).
2. **Commit + push after every prompt** (`git add -A; git commit; git push` on `main`). Meaningful messages per phase.
3. **Decision log discipline**: every real choice gets a timed line in `DECISION_LOG.md` ("HH:MM: I chose X over Y because Z"). Get the time with `Get-Date -Format "HH:mm"`. This is graded — "the AI did it" is not an answer they can give in the viva, so write reasons a human can defend.
4. They value step-by-step explanations, plain language, and being taught ("we plan slowly, then move"). When ambiguous, ask them (they may have PO answers); never silently invent policy.
5. The human must be able to explain every part in a viva — prefer clear small code over clever code, and keep `RULES_NOTES.md`/README in sync when behavior changes.

## 10. Environment cheat sheet

- Run all: `npm run dev` (root; concurrently: api on 8000, customer 3000, ops 3001). Backend dev server is `tsx watch` — it hot-reloads on file save.
- Detached start (PowerShell, from repo root):
  `Start-Process cmd -ArgumentList '/c','npm --prefix backend run dev > api.log 2>&1' -WindowStyle Hidden`
  `Start-Process cmd -ArgumentList '/c','npm run dev > ..\customer.log 2>&1' -WindowStyle Hidden -WorkingDirectory "frontend\customer"`
  `Start-Process cmd -ArgumentList '/c','npm run dev > ..\ops.log 2>&1' -WindowStyle Hidden -WorkingDirectory "frontend\ops"`
- Tests: `npm test` in `backend` (24 passing; vitest; each test file gets a throwaway DB via `src/test/setup.ts` — tests that mutate state should call `seedDatabase()` to reset).
- Scorer: `python check_practice.py http://localhost:8000` (repo root).
- Smoke: `Invoke-WebRequest http://localhost:8000/api/health`, `POST /api/admin/reset`, file a practice claim, check the queue.
- Traps already survived: shadcn CLI v4 changed flags (use `npx shadcn@2.10.0 add -y <component>`; its templates emit Next-style imports — normalize `from "cn"` → `@/lib/utils`, use the unified `radix-ui` package, strip `next-themes`); TS6 removed `baseUrl` (paths only); Vite 8 wants `import.meta.dirname` not `__dirname`; better-sqlite3 is native (Dockerfile has a build stage); `check_practice.py` sorts flags/missing-docs but compares status/notifications exactly.

**Start by re-running the tests and the smoke commands to confirm the environment, then re-read §5 and begin the engine.** Good luck — the hard thinking is already in the decision log; execute it faithfully and explain everything you add the same way.
