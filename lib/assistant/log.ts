/**
 * The assistant's log (`foodtruck_assistant_actions`), written by the server through data-api with the Head of
 * Foodtruck's OWN id (C2-4, konto specs/c2-foodtruck.md). data-api's rule lets Head of Foodtruck read, create and update
 * only their own rows (`user = $CURRENT_USER`), which matches the `row.user === userId` check in confirm. No service
 * account and no static token.
 */
import { dataApi } from "../data-api.ts"
import type { Anvandare } from "../anvandare.ts"
import type { Card, Proposal } from "./impact.ts"

const COLLECTION = "foodtruck_assistant_actions"
export const PROPOSAL_TTL_MS = 10 * 60 * 1000

export type LogStatus = "pending" | "confirming" | "executed" | "failed" | "cancelled" | "expired"

export type LogRow = {
  id: string
  user: string
  prompt: string
  proposal: Proposal
  card: Card
  status: LogStatus
  date_created: string
  executed_at?: string | null
  result?: unknown
}

/** The row's `user` is always the caller's own id (from konto's headers), never anything else. */
export async function logProposal(row: { prompt: string; proposal: Proposal; card: Card }, anv: Anvandare): Promise<string> {
  const created = await dataApi.logWrite<{ id: string }>("POST", `/items/${COLLECTION}?fields=id`, { ...row, user: anv.id, status: "pending" }, anv)
  return created.id
}

export async function getLogRow(id: string, anv: Anvandare): Promise<LogRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  try {
    return await dataApi.logGet<LogRow>(`/items/${COLLECTION}/${id}`, anv)
  } catch {
    return null
  }
}

/**
 * Move a row from `pending` to `to`. Returns false if it was already taken.
 * NOT atomic on its own: an update-by-query reads the matching keys and then
 * updates them, so concurrent calls can both "win" (tested on staging 2026-10-30: up to
 * 7 of 20 parallel claims succeeded). Callers that execute something must hold
 * withRowLock() around claim + execute.
 */
export async function claimRow(id: string, to: LogStatus, anv: Anvandare): Promise<boolean> {
  const updated = await dataApi.logWrite<{ id: string }[]>("PATCH", `/items/${COLLECTION}?fields=id`,
    { query: { filter: { id: { _eq: id }, status: { _eq: "pending" } } }, data: { status: to } }, anv)
  return Array.isArray(updated) && updated.length === 1
}

export async function finishRow(id: string, status: LogStatus, result: unknown, anv: Anvandare): Promise<void> {
  await dataApi.logWrite("PATCH", `/items/${COLLECTION}/${id}?fields=id`, { status, result, executed_at: new Date().toISOString() }, anv)
}

// One Node process serves the app (one container), so an in-process lock per row is
// enough to stop a double click or two tabs from running a proposal twice. If the app
// is ever scaled to several instances, this needs a database-level lock instead.
const locks = new Set<string>()

export async function withRowLock<T>(id: string, fn: () => Promise<T>): Promise<T | "busy"> {
  if (locks.has(id)) return "busy"
  locks.add(id)
  try {
    return await fn()
  } finally {
    locks.delete(id)
  }
}
