Yes. I went beyond simply explaining the PDF and looked at it as a **developer preparing for the ACKO Buildathon judges' test cases**.

There are several ambiguities, missing specifications and edge cases that could cause your implementation to fail even if the main functionality works.

I would separate them into three categories:

1. **Critical ambiguities:** The document doesn't define enough information to implement the logic unambiguously.
2. **Business-rule ambiguities:** Multiple interpretations of an insurance rule are possible.
3. **Technical ambiguities:** The API, database and automation behaviour aren't completely specified.

# **1. Critical ambiguities in the policy rules**

High priority

## **A. Depreciation calculation**

The document specifies depreciation rates but doesn't explain how repair estimates should be structured.

For example:

Suppose a repair estimate contains:

| Description              | Amount  |
| ------------------------ | ------- |
| Front bumper replacement | ₹10,000 |
| Headlight replacement    | ₹5,000  |

The document says plastic depreciation is 50%, but what if the bumper contains both plastic and metal components?

Questions:

- Does every repair estimate line have a `part_type`?
- Can a single line contain multiple material types?
- How should an unknown part type be handled?
- Is depreciation applied to the entire line amount or only the parts component?
- Is GST included in the estimate or calculated separately?

**Why this matters:** Different interpretations produce different payout amounts.

**Clarification needed:** Does every estimate line contain a predefined category such as `METAL`, `PLASTIC`, `GLASS`, `PAINT` and `LABOUR`?

## **B. Zero-depreciation add-on**

The document says zero depreciation applies to the first two approved claims in a policy year.

But several questions remain:

1. Does `FAST_TRACK_APPROVED` count immediately, or only after a human confirms it?
2. Does a claim that is later rejected still count?
3. If a claim is approved but subsequently cancelled, does it count?
4. Are claims counted based on incident date or approval date?
5. What happens if two claims are submitted simultaneously?

The document defines approved statuses, but doesn't explain all the lifecycle transitions.

**My recommended clarification:** Count claims based on their final approved status and incident date within the policy year, with concurrency-safe processing.

## **C. IDV and total-loss calculation**

The document says:

- Total loss candidate: gross estimate greater than 75% of IDV.
- Payout: repair estimate after depreciation minus deductible, capped at IDV.

Consider:

- IDV = ₹5,00,000.
- Gross repair estimate = ₹4,00,000.
- Depreciated repair amount = ₹2,50,000.

The gross estimate is 80% of IDV, so the claim becomes `TOTAL_LOSS_CANDIDATE`.

But should the payout be ₹2,49,000 or ₹4,99,000?

The document doesn't explicitly say whether a total-loss candidate uses the normal repair payout calculation or the IDV-based payout.

This is a particularly important clarification.

## **D. Theft calculation**

The document says theft payout is IDV minus ₹1,000.

However:

- Does theft require the vehicle to be officially declared unrecovered?
- Is FIR submission alone sufficient?
- Is there a waiting period?
- Does the NCB advisory apply to theft claims?
- Does zero depreciation apply to theft?

The document gives a theft formula but doesn't address these operational details.

# **2. Ambiguities in claims processing**

## **E. Claim types are incomplete**

The policy covers:

- Accidents
- Fire
- Theft
- Floods
- Natural calamities
- Broken glass

But the document's required-document table only defines:

- Accident
- Theft
- Flood
- Glass

What about fire claims?

What about damage caused by earthquakes, cyclones or other natural calamities?

There is no document requirement or specific claim-processing workflow for these categories.

**Clarification needed:** Should fire and other natural calamity claims use the same document requirements as accident or flood claims, or should they always go to manual review?

## **F. Document verification – what counts as valid?**

The document only says which documents are required.

It doesn't define how to validate them.

For example:

- Is uploading any image sufficient for `RC`?
- Must the RC registration number match the vehicle's registration number in the policy?
- Must the driving licence be valid on the incident date?
- Does an FIR need a specific number or police-station reference?
- What happens if an uploaded photograph is corrupted?
- Are duplicate documents accepted?

This is an important distinction:

**Document presence is not the same as document validity.**

I'd ask whether the judges expect simple presence checks or actual document-content validation.

## **G. Duplicate claim detection**

The rule says another claim on the same policy with an incident date within three days triggers `DUPLICATE_SUSPECTED`.

But:

1. Does exactly three days count?
2. Does the comparison include both earlier and later incident dates?
3. What if two claims have different claim IDs but the same incident date?
4. What if the other claim is `DOCS_PENDING`?
5. What if the other claim is `MANUAL_REVIEW`?
6. Does a claim with status `SETTLED` count?

The document excludes only `REJECTED` and `AUTO_CLOSED`.

So technically, every other status is included. But the exact date-window interpretation isn't defined.

## **H. Early claim calculation**

The document defines an early claim as an incident less than 15 days after the policy start date.

Suppose:

- Policy starts: 1 December.
- Incident: 15 December.

Is this an early claim?

The difference is exactly 14 days, so yes.

But what about an incident exactly 15 days after the start date?

The wording suggests no.

The document should explicitly specify whether this is based on calendar days or elapsed hours, especially if timestamps are involved.

## **I. Late intimation**

The rule says more than seven days after the incident.

Consider:

- Incident: 1 December, 10 AM.
- Reported: 8 December, 11 AM.

This is seven days and one hour.

Does it trigger `LATE_INTIMATION`?

The PDF doesn't establish whether calculations use timestamps or calendar dates.

This matters because the API specifies timestamps in IST without a timezone suffix.

## **J. HIGH_VALUE threshold**

The rule says payout must be more than ₹1,00,000.

What happens when the payout is exactly ₹1,00,000?

Based on the wording, it should not trigger.

However, there is another issue: should the payout be calculated before or after the compulsory deductible?

The flag definition says estimated payout, suggesting after depreciation and deductible. But this should be confirmed.

# **3. Ambiguities in the R1–R8 decision engine**

Very high priority

This is where I see some of the biggest potential judge-test failures.

## **K. What happens when multiple rules match?**

The document says the first matching rule wins.

This gives us the priority:

R1

Policy inactive

R2

Exclusion

R3

Missing documents

R4

Senior review conditions

R5

Manual review flags

R6

NCB advisory

R7

Fast-track approval

R8

Default manual review

But consider this scenario:

A customer:

- Has an inactive policy.
- Has missing documents.
- Has a high-value claim.

Which status wins?

Answer: `REJECT_RECOMMENDED`, because R1 wins.

This is clear.

However, there is an important question about flags.

**Does the system calculate all applicable flags before applying the first matching rule, or stop flag calculation when a rule matches?**

I strongly recommend calculating all flags independently, then applying the ordered decision rules.

That way, the claims team still sees every warning even if the claim is rejected.

## **L. NCB advisory versus automatic approval**

Consider:

- Payout = ₹5,000.
- NCB at stake = ₹8,000.
- Network garage = true.

R6 matches before R7.

So the claim becomes `CUSTOMER_CONFIRMATION_PENDING`.

But what happens after the customer confirms?

The document does not specify:

- The confirmation API.
- The cancellation option.
- Whether the claim returns to R7.
- Whether payout is recalculated.
- Whether NCB is deducted immediately.

This is a missing workflow.

## **M. Rejection workflow**

The document says rejection must be confirmed by a human.

But it does not specify:

- Who can confirm the rejection?
- How confirmation is recorded.
- Whether there is an admin endpoint.
- What happens if the human rejects the recommendation.
- Whether the claim can be reopened.

This is important because the judges might expect only the recommendation status, or they might expect a complete human-review workflow.

## **N. What exactly qualifies for FAST_TRACK_APPROVED?**

R7 says:

- Payout ≤ ₹25,000.
- Garage is in the network.

But it doesn't explicitly say whether the claim must also have:

- No suspicious flags.
- No unresolved NCB advisory.
- Valid documents.
- No prior duplicate claim.

The rule order handles several of these conditions, but other flags such as `ZERO_DEP_EXHAUSTED` don't have an explicit decision rule.

Should `ZERO_DEP_EXHAUSTED` independently force manual review?

The PDF doesn't say so.

# **4. SLA automation ambiguities**

## **O. Reminder scheduling**

S1 says reminders are sent every 72 hours, with fewer than three reminders already sent.

Consider this timeline:

| Day   | Event                      |
| ----- | -------------------------- |
| Day 0 | Claim becomes DOCS_PENDING |
| Day 3 | Reminder 1                 |
| Day 6 | Reminder 2                 |
| Day 9 | Reminder 3                 |

Now, when should auto-close happen?

S2 says three reminders must already have been sent and at least 15 days must have passed since `status_updated_at`.

But here's the issue:

**Does&#x20;**`status_updated_at`**&#x20;change when a reminder is sent?**

If yes, the 15-day timer could keep resetting.

If no, the timer runs from the original transition to `DOCS_PENDING`.

This needs clarification.

## **P. What if documents arrive after auto-close?**

Suppose the customer uploads missing documents after the claim has become `AUTO_CLOSED`.

Can the claim be reopened?

The PDF doesn't define this.

Possible behaviours:

- Reject the upload.
- Reopen the existing claim.
- Create a new claim.

## **Q. SLA breach timing**

S3 says more than 48 hours.

If a claim has been in `MANUAL_REVIEW` for exactly 48 hours, it should not trigger an SLA breach.

But if it has been in review for 48 hours and one second, it should.

Also:

- Should SLA breach notifications repeat every time the endpoint runs?
- Should only one notification be generated per breach?
- If the claim status changes before the SLA job runs, should the breach be suppressed?

These are idempotency and lifecycle questions.

# **5. API and database ambiguities**

Must clarify before final integration

The document gives three endpoints but doesn't provide a complete API specification.

| Issue           | What's missing                       |
| --------------- | ------------------------------------ |
| Input schema    | Exact fields and data types          |
| Response schema | Complete JSON structure              |
| Validation      | Behaviour for malformed requests     |
| Errors          | HTTP status codes and error messages |
| Database        | Required persistence model           |
| Notifications   | Exact outbox structure               |
| Flags           | Whether flags are strings or objects |
| Reset           | Whether IDs and counters reset too   |
| SLA             | Behaviour on repeated requests       |
| Time            | Exact timestamp parsing rules        |

### **R. Where are&#x20;**`seed_claims.json`**&#x20;and&#x20;**`practice_claims.json`**?**

This is one of the first things I'd investigate.

The API contract references these files, but the PDF alone does not contain their contents.

The judges may have specific claim objects, field names, sample values and expected behaviour in those JSON files.

Without them, you cannot confidently implement the exact input schema.

### **S. What is the expected response format?**

The document shows this response structure:

```
{
  "claim_id": "...",
  "status": "...",
  "flags": [],
  "estimated_payable_inr": 0,
  "missing_documents": [],
  "notifications": []
}
```

But it doesn't specify:

- Whether `flags` contains strings or structured objects.
- Whether notifications include IDs and timestamps.
- Whether the response must include a reason for the decision.
- Whether calculated depreciation must be returned.
- Whether the response includes the updated claim record.

Don't invent these fields if the judges expect an exact schema.

### **T. Database reset behaviour**

`POST /api/admin/reset` must restore the exact seed data.

But what does exact mean?

Should it also reset:

- Notification outbox?
- Reminder counters?
- Claim audit history?
- SLA breach records?
- Previously generated claim records?

I'd expect a complete reset, but the document does not explicitly enumerate the affected tables.

# **6. The 15 questions I'd ask the organizers**

If you have access to the ACKO Buildathon mentors or organizers, these are the questions I'd prioritize.

I've ranked them by how much they could affect implementation and judging.

**Critical clarification questions**

Ask first

0 of 15 clarified

&#x20;Copy all

Can you provide seed_claims.json and practice_claims.json, including their exact schemas and sample records?

For total-loss candidates, should the estimated payout use IDV minus deductible or the normal depreciated repair calculation?

Should all applicable flags be generated even when an earlier triage rule determines the claim status?

How should fire and other natural calamity claims be handled, given that they are covered but absent from the document requirements table?

Should date comparisons use calendar days or exact elapsed hours, particularly for early claims and late intimation?

What exactly counts as an approved claim for zero-dep consumption, and is the count based on incident date or approval date?

What should happen after a customer confirms or declines an NCB advisory?

What is the expected response schema, including the structure of flags and notifications?

Does status_updated_at change when a reminder is sent, or only when the claim status changes?

Can AUTO_CLOSED claims be reopened if the customer subsequently uploads the missing documents?

Should ZERO_DEP_EXHAUSTED trigger a separate review status or simply apply normal depreciation?

Are documents only checked for presence, or must their contents also be validated?

Should the duplicate-claim window include exactly three days and compare both earlier and later incident dates?

Should SLA breach notifications be generated only once per claim or on every subsequent SLA run?

What should happen if the claim payout is exactly equal to the NCB at stake?

# **7. My implementation recommendations**

Not every ambiguity needs to be sent to the organizers. Some can be handled with sensible, documented assumptions.

| Issue                    | My suggested approach                                   |
| ------------------------ | ------------------------------------------------------- |
| Unknown part type        | Reject invalid estimate input or send for manual review |
| Multiple flags           | Calculate all flags independently                       |
| Total loss               | Ask organizers; don't assume IDV payout                 |
| Exactly 3 days duplicate | Treat as inclusive until clarified                      |
| Exactly 7 days late      | Do not flag                                             |
| Exactly 48 hours SLA     | Do not flag                                             |
| NCB equal to payout      | No advisory, because rule says less than                |
| Missing fire workflow    | Use manual review until clarified                       |
| Repeated SLA execution   | Make operations idempotent                              |
| Rejection                | Never automatically finalize or notify                  |

These are proposed implementation assumptions, not additional rules from the PDF.

# **8. One important thing I would investigate immediately**

The biggest missing piece is the actual test data.

Your PDF references:

- `seed_claims.json`
- `practice_claims.json`

These files could answer several questions about the expected data model, claim fields, existing statuses, policy information and test scenarios.

**Can you upload those two JSON files if they were provided with the buildathon?**

I can then perform a much deeper audit by comparing:

1. The written policy rules.
2. The actual input data structure.
3. The expected output structure.
4. Potential edge cases that the judges could test.

That will help us create a rules engine that doesn't just work for the demo, but is much more likely to pass the actual judging test suite.