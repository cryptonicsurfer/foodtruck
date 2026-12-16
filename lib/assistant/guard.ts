/**
 * Every admin-assistant route starts with guard(): kill switch → same-origin → logged
 * in (konto's signature, checked here by kravAdmin() before any data-api call) → Head of Foodtruck → per-user rate
 * limit.
 * Deny by default: a route that skips this is a bug.
 */
import { NextResponse } from "next/server.js"
import { kravAdmin, Nekad, type Anvandare } from "../anvandare.ts"

/** Head of Foodtrucks identitet ur konto:s rubriker (lib/anvandare.ts). Ändringarna och loggen körs med chefens eget id. */
export type Admin = { anv: Anvandare }
export function assistantEnabled(): boolean {
  return process.env.ASSISTANT_ENABLED === "1"
}

const deny = (status: number, error: string) => NextResponse.json({ error }, { status })

/** Same-origin only: blocks cross-site POSTs riding on the session cookie (CSRF). */
function sameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site")
  if (site) return site === "same-origin"
  const origin = req.headers.get("origin")
  if (!origin) return req.method === "GET"
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host")
  try {
    const o = new URL(origin)
    return o.host === host || o.origin === new URL(process.env.APP_URL || "http://localhost:3000").origin
  } catch {
    return false
  }
}

const hits = new Map<string, number[]>()

/** Sliding one-hour window per user and bucket. In memory: one container, restarts reset it. */
function rateLimited(key: string, perHour: number): boolean {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 3600_000)
  if (recent.length >= perHour) {
    hits.set(key, recent)
    return true
  }
  recent.push(now)
  hits.set(key, recent)
  return false
}

export async function guard(req: Request, bucket: "chat" | "confirm" | "status"): Promise<Admin | NextResponse> {
  // Off → the feature doesn't exist (404, not 403)
  if (!assistantEnabled()) return deny(404, "Not found")
  if (!sameOrigin(req)) return deny(403, "Forbidden")
  let anv: Anvandare
  try {
    anv = await kravAdmin()
  } catch (e) {
    if (e instanceof Nekad) return deny(e.status, e.status === 401 ? "Inte inloggad" : "Bara för Head of Foodtruck")
    throw e
  }
  const limits = { chat: 30, confirm: 60, status: 120 }
  if (rateLimited(`${bucket}:${anv.id}`, limits[bucket])) {
    return deny(429, "Du har använt assistenten mycket den senaste timmen. Vänta en stund.")
  }
  return { anv }
}
