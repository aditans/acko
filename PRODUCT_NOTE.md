# Product note: ClaimDesk (one page)

Name: Aditanshu Sahu

## 1. Who I'm building for

**The customer is standing next to their car on the worst day of their month.** Bumper cracked, maybe rain, maybe traffic behind them. They are not "filling in a form"; they want this handled and to know it's handled. My job for them: two minutes to file, zero guessing about documents, and a tracker that tells them what happens next so they never call to ask.

**The ops person is on claim #200 of the day.** Most claims are simple; a few hide risk. My job for them: see in one glance why a claim is here (flags, red exclusions, how long it has sat), act on it in seconds, and never be the one who misses an SLA clock.

## 2. My bet

**Claims that explain themselves.** A typical claim form stops at "submitted" and the ops queue stops at a status label. In ClaimDesk every status tells the customer what happens next ("we need these documents", "a claims officer has it", "your claim pays less than the NCB you'd lose — you decide"), and the engine shows its work in one line, e.g. *"R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track"*. We'll see it on the customer track page (the "what happens next" card is the hero, not a status code) and on the ops claim detail (an engine-decision card with the rule and the reason). If a human can't answer "why did the system do that?" in five seconds, the product failed.

## 3. My two screens

Customer — track page (the single most important thing: **what happens next**):

```
┌────────────────────────────────────────────┐
│ CL-0117                    [Docs needed]    │
│                                            │
│ We need a few documents from you           │
│ Your claim is on hold until these arrive.  │
│ ┌ What happens next ─────────────────────┐ │
│ │ Share them with your officer — this   │ │
│ │ page updates the moment they arrive.  │ │
│ └───────────────────────────────────────┘ │
│ Still needed from you:                    │
│  • Garage repair estimate                 │
│ ── timeline ──                             │
│ ● Claim filed            12 Dec, 2:01 PM   │
│ ○ Docs check             (pending)         │
└────────────────────────────────────────────┘
```

Ops — queue + claim detail (the single most important thing: **why this claim is here, and how long it has been here**):

```
┌───────────────────────────────────────────────┐
│ 2 Needs action  4 Docs pending  6 Approved    │
│ ┌───────────────────────────────────────────┐ │
│ │ CL-0115 Sneha  [Manual review] [3d · SLA] │ │
│ │        flags: (late intimation)  ₹34,500  │ │
│ └───────────────────────────────────────────┘ │
│ claim detail →  Engine decision               │
│   "R5: reported 11 days after incident        │
│    → manual review"                           │
│ Exclusions: ✓ licence  ✓ no alcohol  ✕ …      │
└───────────────────────────────────────────────┘
```

## 4. My assumptions

1. **Total-loss payout** — the rules' summary mentions only theft for the IDV-based payout, but M-2 says "for theft **or total loss**, the payout is the IDV minus the deductible". I follow M-2: a TOTAL_LOSS_CANDIDATE (>75% of IDV) pays IDV − ₹1,000, not the depreciated repair figure. Flagged to the PO.
2. **Boundaries are strict** — "more than" is exclusive: exactly 7 days after the incident is *not* late intimation, exactly ₹1,00,000 is *not* high value, and date math is calendar-date based, not elapsed hours. So a claim reported day 7 at 23:59 for a day-1 incident is still on time.
3. **Flags are facts, not the decision** — every flag is computed on every claim (the ops team sees all warnings even when a higher rule wins), except NCB_ADVISORY which the flag table says is "set by rule R6", so it only appears when R6 is actually the matching rule.

Two more, resolved by PO email: R1/R2 rejections return `missing_documents: []` (the checklist was never reached), and the NCB advisory is the customer's call — decline → WITHDRAWN; continue → re-triage with R6 acknowledged (PC-7 fast-tracks at ₹3,300).

## 5. Plan and cuts

**Plan.** Level 1 first, as a real product: customer app (5-step wizard, tracker), ops desk (queue with filters + audit-trailed detail), one backend + SQLite seeded from the kit (done, 24 tests). Level 2 next: the ops playbook as a pure-TypeScript engine — payout math, B1 doc check, B2 flags, R1–R8 first-match-wins triage, B4 outbox, B5 SLA job — surfaced in both UIs, gated on the practice checker printing 7/7. Then the README (run in ≤3 commands, architecture, full API docs). Level 3 (only with the PO's go-ahead, and after L1+L2 work): the reviewer copilot for ops — an agent that investigates a claim through tools, recommends a decision with clause references, and drafts the customer message, with a human approving every outcome.

**Cuts (deliberate).** No login — the customer app keeps a local list of this device's claims. No document uploads — the kit's model is "tick what you have", so docs are presence checks. No real messaging — notifications live in the outbox exactly as the brief asks. The customer app stays on hand-rolled Tailwind rather than migrating to shadcn for parity's sake. No scheduler daemon for SLA — an on-demand endpoint + an ops "Run SLA" button keeps the demo honest and the laptop the judged environment.
