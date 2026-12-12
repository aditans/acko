/**
 * The Level 3 gateway client — the ONLY place the LLM key is ever read. The key
 * lives in the environment (or backend/.env, gitignored), never in code: this
 * repo is public. The agent is disabled until a key exists, so Level 2 and the
 * demo apps run untouched without it. Any OpenAI-compatible SDK would do; this
 * is a plain fetch to keep it explainable.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_BASE_URL = 'https://lpu-hack.ackodev.com/openai'
/** The competition's $20 budget covers everything — default to the cheap, fast model. */
const DEFAULT_MODEL = 'vultr/glm-5.3-flash'
/** Models allowed by the brief; anything else is rejected loudly. */
export const ALLOWED_MODELS = [
  'vultr/glm-5.3-flash',
  'vultr/glm-5.3',
  'vultr/deepseek-v4.1-flash-1017',
  'vultr/qwen3.8-27b',
  'vultr/qwen3.8-flash-next',
]

/** backend/.env, if present, supplies ACKO_ and AGENT_ variables that the environment
 *  doesn't already define — a 10-line loader instead of a new dependency. */
let envFileLoaded = false
function loadEnvFile(): void {
  if (envFileLoaded) return
  envFileLoaded = true
  try {
    const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.env')
    for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
      if (!match || line.trim().startsWith('#')) continue
      const [, key, value] = match
      if (!/^(ACKO_|AGENT_)/.test(key)) continue
      if (process.env[key] === undefined) process.env[key] = value.replace(/^["']|["']$/g, '')
    }
  } catch {
    // No .env file — the environment is the only source. Fine.
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** OpenAI wire format: user/assistant turns, assistant turns may carry tool_calls,
 *  and each tool call is answered by a `tool` message with the same tool_call_id. */
export type ChatMessage =
  | { role: 'system' | 'user' | 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface ToolDefinition {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface ModelReply {
  content: string
  tool_calls?: ToolCall[]
}

/** The model function the loop talks to — injectable so tests can script a
 *  conversation without the network. */
export type ModelFn = (messages: ChatMessage[], tools: ToolDefinition[]) => Promise<ModelReply>

export function agentConfig(): { apiKey: string; model: string; baseUrl: string } {
  loadEnvFile()
  const model = process.env.AGENT_MODEL || DEFAULT_MODEL
  if (!ALLOWED_MODELS.includes(model)) {
    throw new Error(`AGENT_MODEL "${model}" is not one of the allowed models: ${ALLOWED_MODELS.join(', ')}`)
  }
  return {
    apiKey: process.env.ACKO_LLM_API_KEY ?? '',
    model,
    baseUrl: process.env.AGENT_LLM_BASE_URL || DEFAULT_BASE_URL,
  }
}

export function agentEnabled(): boolean {
  try {
    return agentConfig().apiKey.length > 0
  } catch {
    return false // misconfigured AGENT_MODEL still disables cleanly
  }
}

/** One chat-completions round trip against the hackathon gateway. */
export async function gatewayModel(messages: ChatMessage[], tools: ToolDefinition[]): Promise<ModelReply> {
  const { apiKey, model, baseUrl } = agentConfig()
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', max_tokens: 1024 }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`LLM gateway ${res.status}: ${body.slice(0, 400)}`)
  }
  const data = (await res.json()) as { choices: { message: ModelReply }[] }
  const message = data.choices?.[0]?.message
  if (!message) throw new Error('LLM gateway returned no message')
  return { content: message.content ?? '', tool_calls: message.tool_calls }
}
