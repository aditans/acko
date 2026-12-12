/**
 * The Level 3 agent's tools (plan §7): thin wrappers over the existing repo
 * functions — the agent can read reference data, run the pure Level 2 engine as
 * a dry-run preview, and file a claim through the same audited path as the
 * wizard. There is deliberately no tool for status changes, notes or document
 * handling: the agent can never approve, reject or close anything. The single
 * write tool, file_claim, refuses until the customer has pressed the "File this
 * claim" button in the app (decision #56) — stricter than the brief's "never
 * approves money on its own".
 */

import { db } from '../db.js'
import { REQUIRED_DOCS } from '../engine/documents.js'
import { evaluateNewClaim } from '../engine/index.js'
import { newClaimSchema } from '../schemas.js'
import { addEvent, fileNewClaim, filingResponse, getGarageForEngine, getPolicyForEngine, getPriorClaimsOnPolicy, serializePolicy } from '../repo.js'
import { nowIst } from '../util/time.js'
import type { NewClaim } from '../types.js'
import type { ToolDefinition } from './llm.js'

/** Accepted document types, derived from the engine's B1 table — one source of truth. */
const DOC_TYPES = [...new Set(Object.values(REQUIRED_DOCS).flat())].sort()
const CANONICAL_CAUSES = [
  'collision', 'accident', 'fire', 'theft', 'flood', 'natural_calamity', 'glass', 'broken_glass',
  'stone', 'storm', 'hail', 'cyclone', 'earthquake', 'mechanical_breakdown', 'electrical_breakdown', 'wear_and_tear',
] as const

function isCanonicalCause(cause: string): cause is (typeof CANONICAL_CAUSES)[number] {
  return CANONICAL_CAUSES.includes(cause as (typeof CANONICAL_CAUSES)[number])
}

/** The claim draft the model assembles from the conversation — exactly the
 *  POST /claims body minus claim_id/reported_at, which only the server may set. */
const draftParameters = {
  type: 'object',
  required: ['policy_no', 'claim_type', 'incident_date', 'garage_id', 'declarations', 'estimate'],
  properties: {
    policy_no: { type: 'string', description: 'Policy number, e.g. MP-1006 — from lookup_policy, not guessed' },
    claim_type: { type: 'string', enum: ['accident', 'theft', 'flood', 'glass'] },
    incident_date: { type: 'string', description: 'YYYY-MM-DD — resolve the customer’s words ("yesterday") against today’s date' },
    garage_id: { type: 'string', description: 'A garage_id returned by list_garages, or the garage the customer named once you confirmed it exists' },
    description: { type: 'string', description: 'What happened, in one or two plain sentences' },
    declarations: {
      type: 'object',
      required: ['driver_had_valid_licence', 'alcohol_involved', 'commercial_use', 'cause'],
      properties: {
        driver_had_valid_licence: { type: 'boolean', description: 'The customer says the driver held a valid licence' },
        alcohol_involved: { type: 'boolean' },
        commercial_use: { type: 'boolean' },
        cause: {
          type: 'string',
          enum: CANONICAL_CAUSES,
          description: 'Use a canonical cause. A vehicle hitting the insured car or an impact with an object is collision; keep the customer’s full wording in description. Ask if the cause is unclear. Never copy a narrative sentence into this field.',
        },
      },
    },
    documents_submitted: {
      type: 'array',
      items: { type: 'string', enum: DOC_TYPES },
      description: 'Only documents the customer says they already have. Empty is fine — the engine lists what is missing.',
    },
    estimate: {
      type: 'array',
      description: 'Damage lines. part_type drives depreciation — never guess it: ask the customer what was damaged when unsure.',
      items: {
        type: 'object',
        required: ['item', 'part_type', 'amount_inr'],
        properties: {
          item: { type: 'string', description: 'e.g. "Front bumper", "Windshield"' },
          part_type: { type: 'string', enum: ['plastic', 'rubber', 'fibreglass', 'glass', 'paint', 'labour', 'metal', 'total'] },
          amount_inr: { type: 'integer', description: 'Rupees' },
        },
      },
    },
  },
} as const

export const AGENT_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'lookup_policy',
      description: 'Verify the customer’s policy by policy number + registration number. Call this before anything else.',
      parameters: {
        type: 'object',
        required: ['policy_no', 'reg_no'],
        properties: {
          policy_no: { type: 'string' },
          reg_no: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_garages',
      description: 'Garage options for a city (pass the policy’s city unless the customer names another). Network garages enable fast-track payouts.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'Exact city name, e.g. "Jaipur"' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'preview_claim',
      description: 'Dry-run the Level 2 rules engine on the assembled draft — payout, required documents, risk flags and triage. Does NOT file. Always call this before file_claim and explain the result to the customer.',
      parameters: draftParameters,
    },
  },
  {
    type: 'function',
    function: {
      name: 'file_claim',
      description: 'File the claim for real, through the same audited path as the app’s wizard. Refuses with CUSTOMER_CONFIRMATION_REQUIRED until the customer has pressed the "File this claim" button — then call it again.',
      parameters: draftParameters,
    },
  },
]

export interface ToolContext {
  /** True only while the request came from the customer pressing "File this claim". */
  confirmed: boolean
}

export interface ToolOutcome {
  result: unknown
  /** Set when file_claim actually created a claim — drives the UI's success card. */
  filedClaimId?: string
}

/** Parse the model's draft against the same zod schema POST /claims uses, then
 *  strip the one field only the server may set. `reported_at` is honored when
 *  present — identical semantics to the judged endpoint (stamped when absent). */
function validateDraft(args: Record<string, unknown>): { draft: NewClaim } | { error: unknown } {
  const parsed = newClaimSchema.safeParse({ ...args, claim_id: undefined })
  if (!parsed.success) {
    return { error: { error: 'INVALID_DRAFT', message: parsed.error.issues.map((i) => `${i.path.join('.') || 'draft'}: ${i.message}`).join('; ') } }
  }
  if (!isCanonicalCause(parsed.data.declarations.cause)) {
    return {
      error: {
        error: 'INVALID_DRAFT',
        message: 'cause must be a canonical category. For an impact with another vehicle or an object, use "collision" and keep the customer’s narrative in description.',
      },
    }
  }
  return { draft: parsed.data as NewClaim }
}

/** The engine's dry-run gather — identical reads to filing, zero writes. */
function previewDecision(draft: NewClaim): { error: { error: string; message: string } } | { decision: ReturnType<typeof evaluateNewClaim> } {
  const policy = getPolicyForEngine(draft.policy_no)
  if (!policy) return { error: { error: 'POLICY_NOT_FOUND', message: `No policy ${draft.policy_no}` } }
  const garage = getGarageForEngine(draft.garage_id)
  if (!garage) return { error: { error: 'GARAGE_NOT_FOUND', message: `No garage ${draft.garage_id}` } }
  const claim: NewClaim = { ...draft, reported_at: draft.reported_at ?? nowIst() }
  return { decision: evaluateNewClaim({ claim, policy, garage, priorClaimsOnPolicy: getPriorClaimsOnPolicy(claim.policy_no) }) }
}

export async function executeAgentTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  switch (name) {
    case 'lookup_policy': {
      const policy_no = String(args.policy_no ?? '').trim()
      const reg_no = String(args.reg_no ?? '').trim()
      // Same lookup as GET /api/policies/lookup (case-insensitive on the reg no).
      const row = db.prepare('SELECT * FROM policies WHERE policy_no = ? AND UPPER(reg_no) = UPPER(?)').get(policy_no, reg_no) as any | undefined
      return {
        result: row
          ? serializePolicy(row)
          : { error: 'POLICY_NOT_FOUND', message: 'No policy matches that policy number and registration — ask the customer to check both.' },
      }
    }

    case 'list_garages': {
      const city = typeof args.city === 'string' && args.city.trim() ? args.city : undefined
      const rows = (
        city
          ? db.prepare('SELECT * FROM garages WHERE city = ? ORDER BY name').all(city)
          : db.prepare('SELECT * FROM garages ORDER BY name').all()
      ) as any[]
      return {
        result: {
          garages: rows.map((g) => ({ garage_id: g.garage_id, name: g.name, city: g.city, network: !!g.network })),
        },
      }
    }

    case 'preview_claim': {
      const parsed = validateDraft(args)
      if ('error' in parsed) return { result: parsed.error }
      const outcome = previewDecision(parsed.draft)
      if ('error' in outcome) return { result: outcome.error }
      const d = outcome.decision
      return {
        result: {
          filed: false,
          status: d.status,
          rule_id: d.ruleId,
          reason: d.reason,
          estimated_payable_inr: d.estimatedPayableInr,
          flags: d.flags,
          missing_documents: d.missingDocuments,
          ncb_at_stake_inr: d.ncbAtStakeInr,
          notifications: ['ACK', ...d.notifications.map((n) => n.template)],
        },
      }
    }

    case 'file_claim': {
      if (!ctx.confirmed) {
        return {
          result: {
            error: 'CUSTOMER_CONFIRMATION_REQUIRED',
            message: 'The customer has not pressed the "File this claim" button yet. Present the preview summary and ask them to confirm in the app — nothing has been filed.',
          },
        }
      }
      const parsed = validateDraft(args)
      if ('error' in parsed) return { result: parsed.error }
      const result = fileNewClaim(parsed.draft)
      if (!result.ok) return { result: { error: result.code, message: result.message } }
      const at = nowIst()
      // plan §7: agent writes stay audited with actor 'agent' in claim_events.
      addEvent(result.filed.claim_id, at, 'agent', 'FILED_VIA_AGENT', 'Filed through the chat assistant after the customer confirmed in the app')
      return { result: { filed: true, ...filingResponse(result.filed.claim_id, result.decision) }, filedClaimId: result.filed.claim_id }
    }

    default:
      return { result: { error: 'UNKNOWN_TOOL', message: `There is no tool called ${name}.` } }
  }
}
