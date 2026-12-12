Absolutely. I've gone through your entire 5-page PDF, and I'll explain it from scratch, assuming you're building the solution for the **ACKO Buildathon**.

The document is essentially your project's instruction manual. It tells you:

1. What insurance rules your system must follow.
2. How an insurance claim should be evaluated.
3. How to automate the claims department's work.
4. What APIs your application must expose so the judges can test it.

The most important thing to understand is that **you're not building a normal insurance website. You're building an automated motor insurance claims processing system.**

# **1. First, understand the problem you're solving**

Imagine someone owns a car insured by ACKO.

One day, they get into an accident. Their car's bumper, headlights and bonnet are damaged.

They submit an insurance claim.

Traditionally, the insurance company's claims team has to:

- Check whether the insurance policy is valid.
- Verify the customer's documents.
- Calculate how much the insurance company should pay.
- Check for suspicious claims.
- Decide whether the claim can be approved automatically or needs human intervention.
- Notify the customer about the result.

Your application is supposed to automate much of this process.

**The system you're building**

**Customer submits an insurance claim**

**Your system validates the policy and documents**

**Calculates claim amount and detects risk flags**

**Claims decision engine**

**Auto approval**

**Human review**

**Notifications and claim tracking**

This is the overall concept.

# **2. Part A – Insurance policy rules**

*Pages 1–2 of your PDF.*

This section defines the rules your application must follow when calculating an insurance claim.

Think of this as the insurance company's rulebook.

## **A. What does the insurance cover?**

The given policy covers damage to a privately owned car caused by:

- Accidents.
- Fire.
- Theft.
- Floods and natural calamities.
- Broken glass.

Third-party liability is explicitly outside the scope of this buildathon.

## **B. What is IDV?**

IDV stands for Insured Declared Value.

It's essentially the maximum amount the insurance company will pay for the insured car in the policy year.

For example:

Suppose:

- Your car's IDV = ₹8,00,000.
- Your car gets completely damaged in an accident.

The insurance company cannot pay more than ₹8,00,000 under this policy.

## **C. What is a compulsory deductible?**

Every claim has a compulsory deductible of ₹1,000.

This means the customer has to bear the first ₹1,000 of the claim.

For example:

| Description              | Amount  |
| ------------------------ | ------- |
| Approved repair estimate | ₹50,000 |
| Deductible               | ₹1,000  |
| Insurance payout         | ₹49,000 |

Even if the repair costs ₹50,000, the insurer pays only ₹49,000, assuming no other deductions.

## **D. What is depreciation?**

This is one of the most important rules in your project.

Car components lose value over time. Insurance companies account for this when calculating repair payouts.

The PDF specifies the following depreciation rates:

| Component        | Depreciation       |
| ---------------- | ------------------ |
| Plastic / Rubber | 50%                |
| Fibreglass       | 30%                |
| Glass            | 0%                 |
| Paint            | 25%                |
| Labour           | 0%                 |
| Metal            | Depends on car age |

Metal depreciation depends on the age of the vehicle:

| Car age         | Depreciation |
| --------------- | ------------ |
| Up to 6 months  | 0%           |
| 7–12 months     | 5%           |
| 13–24 months    | 10%          |
| 25–36 months    | 15%          |
| 37–48 months    | 25%          |
| 49–60 months    | 35%          |
| Above 60 months | 40%          |

### **Let's understand with an example.**

Suppose a car has the following repair estimate:

| Component          | Repair cost |
| ------------------ | ----------- |
| Metal bumper       | ₹10,000     |
| Plastic components | ₹4,000      |
| Glass              | ₹5,000      |
| Labour             | ₹2,000      |
| **Total**          | **₹21,000** |

Assume the car is 30 months old.

Metal depreciation = 15%.

Your calculation would be:

| Component | Original    | Depreciation | Payable     |
| --------- | ----------- | ------------ | ----------- |
| Metal     | ₹10,000     | 15%          | ₹8,500      |
| Plastic   | ₹4,000      | 50%          | ₹2,000      |
| Glass     | ₹5,000      | 0%           | ₹5,000      |
| Labour    | ₹2,000      | 0%           | ₹2,000      |
| **Total** | **₹21,000** |              | **₹17,500** |

Now subtract the compulsory deductible:

₹17,500 − ₹1,000 = ₹16,500.

Final estimated payout: ₹16,500

This is the calculation engine you'll need to implement in your backend.

## **E. What is zero-depreciation insurance?**

This is an additional insurance benefit called a zero-dep add-on.

Normally, depreciation is deducted from the repair estimate. But if a customer has this add-on, depreciation is waived for the first two approved claims in the policy year.

Example:

A customer has zero-dep insurance.

- First approved claim: No depreciation.
- Second approved claim: No depreciation.
- Third approved claim: Normal depreciation applies.

An approved claim means its status is one of:

- `FAST_TRACK_APPROVED`
- `APPROVED`
- `SETTLED`

Important: Your system must count approved claims within the current policy year, not the customer's lifetime claims.

## **F. When should a claim be rejected?**

The document defines four exclusions.

**Conditions where nothing is payable**

1. Driver did not have a valid driving licence.
2. Driver was under the influence of alcohol or drugs.
3. Private car was being used commercially, such as a taxi.
4. Damage resulted from mechanical/electrical breakdown or wear and tear.

For example, if someone's engine stops working because of mechanical failure, they cannot claim under this policy.

Your system should detect these conditions and recommend rejection.

However, remember that the document says `REJECT_RECOMMENDED`, not immediate rejection. A human must confirm the rejection before the customer is notified.

## **G. Policy validity**

A claim is valid only if the incident happened during the policy's active period.

Suppose:

- Policy starts: 1 January 2026.
- Policy expires: 31 December 2026.
- Accident happens: 15 December 2026.

The claim passes the policy-date check.

But if the accident happens on 5 January 2027, the claim fails.

Both the start and end dates are inclusive.

## **H. What is a network garage?**

ACKO has partnered garages where customers can get cashless repairs.

There are two possibilities:

| Garage type        | Process                                                  |
| ------------------ | -------------------------------------------------------- |
| Network garage     | Insurance company settles eligible repair costs directly |
| Non-network garage | Customer pays first and gets reimbursed                  |

Your system needs to know whether `network: true` or `network: false`.

This matters particularly when deciding fast-track approval.

## **I. What is NCB?**

NCB means No Claim Bonus.

It is a discount a customer receives on their own-damage premium for not making claims.

For example:

- Base own-damage premium = ₹10,000.
- NCB discount = 20%.
- NCB benefit = ₹2,000.

If the customer makes a claim, the NCB discount at the next renewal drops to 0%.

So the customer potentially loses ₹2,000 in future savings.

This creates an interesting problem.

Imagine:

- Estimated insurance payout = ₹1,500.
- NCB benefit at stake = ₹2,000.

Should the customer actually make the claim?

Probably not, because the future discount they lose is greater than the money they receive.

Your system must identify this situation and ask the customer to confirm whether they want to proceed.

This is called the `NCB_ADVISORY` mechanism.

# **3. Part B – Claims operations playbook**

Most important section for automation

*Pages 2–4 of your PDF.*

This is where your project becomes interesting.

Part A tells you what the insurance rules are.

Part B tells you how to build an automated system that applies those rules and makes decisions.

There are five major components.

## **A. B1 – Document verification**

Different claim types require different documents.

| Claim type | Required documents                           |
| ---------- | -------------------------------------------- |
| Accident   | RC, Driving Licence, Repair Estimate, Photos |
| Theft      | RC, Driving Licence, FIR, Both Keys          |
| Flood      | RC, Photos, Repair Estimate                  |
| Glass      | RC, Photos, Repair Estimate                  |

What do these documents mean?

- `RC`: Registration Certificate of the vehicle.
- `DRIVING_LICENCE`: Driver's licence.
- `REPAIR_ESTIMATE`: Garage's repair quotation.
- `PHOTOS`: Photographs of vehicle damage.
- `FIR`: First Information Report filed with police.
- `BOTH_KEYS`: Both original vehicle keys.

### **Example**

A customer submits an accident claim.

They upload:

- RC.
- Driving licence.
- Vehicle photographs.

But they forget the repair estimate.

Your system should identify:

**Document verification**

Incomplete

RC

Driving licence

Photos

Repair estimate

**System response**

Status: DOCS_PENDING

Missing document: `REPAIR_ESTIMATE`

Notification: `DOCS_MISSING`

The important thing is that your system should explicitly return which documents are missing.

It should not simply say that the claim is incomplete.

## **B. B2 – Risk flags**

This is another extremely important feature.

A flag is basically a warning generated when a claim matches a particular condition.

Your application needs to calculate these flags automatically whenever a new claim is submitted.

There are seven main flags plus the NCB advisory.

| Flag                   | Meaning                                                          |
| ---------------------- | ---------------------------------------------------------------- |
| `EARLY_CLAIM`          | Accident happened less than 15 days after policy started         |
| `LATE_INTIMATION`      | Claim reported more than 7 days after accident                   |
| `DUPLICATE_SUSPECTED`  | Another non-rejected claim exists within 3 days of this incident |
| `TOTAL_LOSS_CANDIDATE` | Gross repair estimate exceeds 75% of IDV                         |
| `HIGH_VALUE`           | Estimated payout exceeds ₹1 lakh                                 |
| `ZERO_DEP_EXHAUSTED`   | Two zero-dep claims have already been approved                   |
| `NCB_ADVISORY`         | Claim payout is less than the NCB benefit at stake               |

Let's understand these with examples.

**1. EARLY_CLAIM**

Policy started on 1 December.

Accident occurred on 8 December.

Only seven days have passed.

Therefore, the system generates `EARLY_CLAIM`.

**2. LATE_INTIMATION**

Accident happened on 1 December.

Customer reported it on 10 December.

Nine days have passed.

The system generates `LATE_INTIMATION`.

**3. DUPLICATE_SUSPECTED**

Suppose the same customer has already submitted a claim for an accident on 5 December.

Another claim is submitted for an incident on 7 December.

The system suspects duplication because both incidents are within three days.

It generates `DUPLICATE_SUSPECTED`.

**4. TOTAL_LOSS_CANDIDATE**

Suppose:

- IDV = ₹8 lakh.
- Gross repair estimate = ₹6.5 lakh.

75% of ₹8 lakh = ₹6 lakh.

Since ₹6.5 lakh is greater than ₹6 lakh, the system generates `TOTAL_LOSS_CANDIDATE`.

**5. HIGH_VALUE**

If the calculated estimated payout is more than ₹1,00,000, the system generates `HIGH_VALUE`.

Notice that this uses the payout after applicable deductions, not the gross repair estimate.

## **C. B3 – The claim decision engine**

Core business logic

This is arguably the most important part of the entire PDF.

The document defines eight rules, R1 through R8.

Your system must evaluate them in order.

**The first matching rule wins.**

This is critical. Do not simply check all conditions and randomly choose a status.

Here's the complete decision table:

| Rule | Condition                                 | Result                          |
| ---- | ----------------------------------------- | ------------------------------- |
| R1   | Policy inactive                           | `REJECT_RECOMMENDED`            |
| R2   | Exclusion applies                         | `REJECT_RECOMMENDED`            |
| R3   | Required documents missing                | `DOCS_PENDING`                  |
| R4   | Theft, total loss or high value           | `SENIOR_REVIEW`                 |
| R5   | Early claim, late intimation or duplicate | `MANUAL_REVIEW`                 |
| R6   | NCB loss exceeds payout                   | `CUSTOMER_CONFIRMATION_PENDING` |
| R7   | Payout ≤ ₹25,000 and network garage       | `FAST_TRACK_APPROVED`           |
| R8   | Anything else                             | `MANUAL_REVIEW`                 |

Let's walk through an actual example.

Imagine:

- Car IDV: ₹8 lakh.
- Accident repair estimate: ₹20,000.
- All documents uploaded.
- Policy active.
- No exclusions.
- Customer has not made previous claims.
- Network garage: Yes.
- Estimated payout: ₹18,000.

Your application checks:

**Claim decision walkthrough**

1. **R1 – Policy active?**

   Pass
2. **R2 – Any exclusions?**

   Pass
3. **R3 – Documents complete?**

   Pass
4. **R4 – Theft, total loss or high value?**

   Pass
5. **R5 – Early, late or duplicate?**

   Pass
6. **R6 – NCB advisory applicable?**

   Pass
7. **R7 – Payout ≤ ₹25,000 and network garage?**

   Matched!

**Final status**

FAST_TRACK_APPROVED

The claim is automatically approved for the estimated amount.

This is how your rules engine should work.

### **What do the different statuses mean?**

| Status                          | Meaning                                            |
| ------------------------------- | -------------------------------------------------- |
| `FAST_TRACK_APPROVED`           | Automatically approved                             |
| `MANUAL_REVIEW`                 | Requires claims-team evaluation                    |
| `SENIOR_REVIEW`                 | Requires senior-level evaluation                   |
| `DOCS_PENDING`                  | Waiting for documents                              |
| `CUSTOMER_CONFIRMATION_PENDING` | Waiting for customer decision                      |
| `REJECT_RECOMMENDED`            | Rejection recommended, awaiting human confirmation |
| `APPROVED`                      | Approved                                           |
| `SETTLED`                       | Claim settled                                      |
| `AUTO_CLOSED`                   | Automatically closed                               |

One important distinction: `REJECT_RECOMMENDED` does not mean the system can immediately reject the customer. The document explicitly requires human confirmation.

## **D. B4 – Notifications**

Your application also needs to generate notifications.

But there's a catch: you do not need to actually send SMS or emails.

The PDF specifically says to write notifications into an **outbox**.

An outbox is essentially a database table or collection where messages are stored for delivery.

For example:

| Event               | Recipient       | Notification |
| ------------------- | --------------- | ------------ |
| New claim           | Customer        | ACK          |
| Documents missing   | Customer        | DOCS_MISSING |
| Fast-track approval | Customer        | APPROVED     |
| NCB advisory        | Customer        | NCB_ADVISORY |
| SLA breach          | Operations lead | SLA_BREACH   |

Suppose a claim gets `DOCS_PENDING`.

Your application should create a notification like:

**ACKO Claims Notification**

DOCS_MISSING

Your claim is currently pending because some documents are missing.

Please upload your repair estimate to continue processing your claim.

This is an example notification, not an actual message sent.

## **E. B5 – SLA automation**

SLA means Service Level Agreement.

In simple terms, it defines how quickly the claims team or customer must take action.

Your application must automatically monitor pending claims.

There are three rules.

**S1 – Send reminders**

If:

- Claim status is `DOCS_PENDING`.
- Fewer than three reminders have been sent.
- At least 72 hours have passed since the last reminder, or since the status was updated if no reminder exists.

Then:

- Send a `REMINDER`.
- Increase `reminders_sent` by one.

**S2 – Automatically close claims**

If:

- Claim status is `DOCS_PENDING`.
- Three reminders have already been sent.
- At least 15 days have passed since `status_updated_at`.

Then:

- Change status to `AUTO_CLOSED`.
- Generate `AUTO_CLOSED` notification.

**S3 – Alert operations team**

If:

- Claim is in `MANUAL_REVIEW` or `SENIOR_REVIEW`.
- More than 48 hours have passed since `status_updated_at`.

Then:

\- Generate `SLA_BREACH` notification for the operations lead.

This means your backend needs a scheduled job or an endpoint that can run these checks.

# **4. Part C – API contract**

*Page 5 of your PDF.*

Now we reach the technical requirements.

This section tells you exactly how the judges will communicate with your backend.

You must implement three endpoints.

An API endpoint is simply a URL through which another application can communicate with yours.

For example, your frontend sends a claim to your backend, your backend processes it and returns a result in JSON format.

### **API 1: Reset database**

POST /api/admin/reset

Purpose: Reset the database to the exact original seed data.

Request:

```
{}
```

Why is this required?

Imagine judges test 20 different claims.

Your database will keep changing as claims get approved, rejected or closed.

Before running another test, judges need a way to restore everything to its original state.

This endpoint does that.

### **API 2: Submit a claim**

POST /api/claims

This is the main endpoint.

It accepts a claim object, processes all the policy rules, calculates payout, generates flags and returns the decision.

Conceptually:

```
{
  "claim_id": "CLM001",
  "status": "FAST_TRACK_APPROVED",
  "flags": [],
  "estimated_payable_inr": 16500,
  "missing_documents": [],
  "notifications": []
}
```

The above is an illustrative response, not the exact required input schema.

The important thing is that you must preserve the field names expected by the judges.

### **API 3: Run SLA automation**

POST /api/admin/run-sla

This endpoint runs the reminder, auto-close and SLA-breach checks.

Request:

```
{
  "now": "2026-12-12T18:00:00"
}
```

Example response:

```
{
  "actions": [
    {
      "claim_id": "CLM001",
      "action": "REMINDER_SENT"
    },
    {
      "claim_id": "CLM002",
      "action": "AUTO_CLOSED"
    }
  ]
}
```

The timestamps must be in IST and must not include a timezone suffix.

**Important:** The judges will test your actual backend endpoints. A beautiful frontend alone will not satisfy this API contract.

# **5. How I would structure the actual application**

Now that you understand the rules, let's translate them into software architecture.

I'd recommend building this as a backend-first application, with a dashboard for claims officers.

**Recommended system architecture**

**Frontend dashboard**

Customer claims + Admin / Claims officer dashboard

**Backend API**

POST /api/claims · POST /api/admin/reset · POST /api/admin/run-sla

**Payout engine**

Depreciation, IDV, deductible, NCB

**Policy validator**

Validity and exclusions

**Rules engine**

R1–R8 decision logic

**SLA engine**

Reminders and escalation

**Database**

Policies · Claims · Documents · Notifications · Audit logs

### **Suggested technology stack**

| Component   | Technology                             |
| ----------- | -------------------------------------- |
| Frontend    | React + Tailwind CSS                   |
| Backend     | Python FastAPI                         |
| Database    | SQLite initially, PostgreSQL if needed |
| API testing | Postman                                |
| Scheduling  | APScheduler or scheduled endpoint      |
| Deployment  | Localhost for judging, cloud optional  |

You can also use Node.js with Express if your team is more comfortable with JavaScript.

# **6. What should your dashboard actually display?**

I would build three main interfaces.

**1. Claims overview dashboard**

[SAAS - Insurance Claim Dashboard by The Cherry-Haus on Dribbble](https://images.openai.com/static-rsc-4/tzycxjeMQz25scuQ8KNcHiQwGh4o96W-bfVVvt8RQO3cJEI-rM-tSohFVqZOKh-4iblSCQgEpzqfc1yecMRL7S39f-II3vjImPZSeI4VajXHWRwQG6tivXykVp1MpO6Fo_LlgWQLRA-bu2nXuJG6i8y55c8Oxl4RzGNH7Qs_PK4?purpose=inline)

[dribbble.com](https://dribbble.com/shots/27054831-SAAS-Insurance-Claim-Dashboard?utm_source=chatgpt.com)

Show:

- Total claims received.
- Automatically approved claims.
- Pending claims.
- Claims requiring senior review.
- SLA breaches.

**2. Individual claim analysis**

[10 Best Custom Insurance Software Development Companies in 2026](https://images.openai.com/static-rsc-4/iJPYAOEuJrfmdayJ8hNjyVhE651cBL6Zxt80l7zlllZ9c7GdewewWCi1OEl7fKjhIbx9PTzLIw42NV8x7v4hA4x0NEFKR8XlotvoX-IGT-0RQJkqtUvwlZqcWnFutEikZNYgwXmzQFSbeCtbBG-apQSuqra9BKjD9VZUr0hAf9o?purpose=inline)

[stratoflow.com](https://stratoflow.com/best-custom-insurance-software-development-companies/?utm_source=chatgpt.com)

Show:

- Customer and vehicle details.
- Document verification checklist.
- Estimated payout calculation.
- Risk flags.
- Decision and reason.

**3. Claims operations dashboard**

[ASPEN - Insurance Management Platform by CMARIX](https://images.openai.com/static-rsc-4/g35lliLQqxFLCpT4XNiPyM_LVUCZdTIgol1zWIQa7OH-NWot746z4yTfEZV3iOtVbF6gdUwobWrxBPEwtN-x0ltm0_bFk9jf_k0h3XAlV3bqpEX0G3c6zpeRy4NsyrI0AxoFSV_-WEFPZYCe1dlhCFshI-jvJ478upcireiJU2c?purpose=inline)

[cmarix.com](https://www.cmarix.com/aspen-insurance-claims-management-platform.html?utm_source=chatgpt.com)

Show:

- Pending customer documents.
- Claims awaiting human review.
- Senior review queue.
- Reminder history.
- SLA breach alerts.

# **7. What will probably matter most to the judges?**

Based on the PDF, I'd prioritize implementation in this order:

**Buildathon implementation checklist**

0/8 completed

**Implement all three API endpoints**

The judges explicitly call these endpoints.

**Build payout calculation engine**

Depreciation, zero-dep, deductible and IDV.

**Implement R1–R8 decision engine**

Correct order; first matching rule wins.

**Implement document validation and flags**

All required documents and risk conditions.

**Implement SLA automation**

72-hour reminders, auto-close and 48-hour escalation.

**Build notifications outbox**

Generate the correct notifications without sending real messages.

**Build polished frontend dashboard**

Make the workflow understandable and demonstrate it.

**Test edge cases against seed data**

Verify boundary dates, thresholds and status transitions.

# **8. Three things you should be particularly careful about**

These are potential sources of bugs in the implementation:

1\. **Rule priority:** If a claim is both high-value and missing documents, R3 wins because it comes before R4. Don't process rules in a different order.

2\. **Date calculations:** The document has precise date boundaries. For example, a claim reported exactly seven days after the incident does not trigger `LATE_INTIMATION`, because the rule says more than seven days.

3\. **Human intervention:** Your application recommends rejection, but cannot automatically notify a customer that their claim has been rejected. Similarly, manual and senior reviews must remain separate statuses.

One more important point: this PDF describes a synthetic insurance product created specifically for the ACKO Buildathon. It is not an actual ACKO policy or a statement of ACKO's real-world claims practices.

## **My suggestion for your next step**

Before writing frontend code, I would first implement and test the backend decision engine. It is the heart of this challenge, and everything else depends on it.

I can take you through the next stage by turning this PDF into a complete technical implementation plan, including database schemas, API request/response structures, backend modules, rule-engine pseudocode and test cases matching the judges' requirements.