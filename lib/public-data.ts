/**
 * Server-only data access for the public control page (/idag) and the cancellation log.
 *
 * C2 (konto specs/c2-foodtruck.md, "Tjänstekontona"): no service account and no token.
 * - /idag reads ANONYMOUSLY through data-api (lib/data-api.ts `anonymt`). data-api gives an anonymous call only the read
 *   rules of the public policy for foodtruck, with the same field list as before: no owner, no contact details.
 * - The cancellation log is written by the user who cancels, with their own id (`cancelBooking` in app/actions.ts).
 *   Foodtruckers only for their own truck (the rule is in data-api).
 *
 * The page is off unless PUBLIC_SCHEDULE_ENABLED=1 (404). The cancellation log is written either way.
 */
import { anonymt, dataApi } from "./data-api.ts"
import type { Anvandare } from "./anvandare.ts"
import { addDays, withZone, type RawBooking, type RawCancelled, type RawSpace } from "./public-schedule.ts"

export const CANCELLED = "foodtruck_cancelled_bookings"

export function publicScheduleEnabled(): boolean {
  return process.env.PUBLIC_SCHEDULE_ENABLED === "1"
}

// Taket i data-api (60 anonyma anrop per minut och adress) gäller inte längre appens anrop: efter bf-data-api #30 M1
// räknas bara anrop som kommer genom Caddy (TRUSTED_PROXY), och /idag frågar från appens nät. Ett /idag-besök kan
// alltså inte stänga /idag för andra genom att bläddra mellan dagar. Därför finns inget tak här i appen, bara
// cachen nedan. Ändras taket i data-api måste det här tänkas om (granskningen av foodtruck #24, Skriv upp 2).
function req<T>(path: string): Promise<T> {
  return anonymt<T>(path, AbortSignal.timeout(8000))
}

export type DayData = {
  spaces: RawSpace[]
  bookings: RawBooking[]
  blocks: any[]
  /** null = the cancellation log could not be read (the page says so, never shows "none"). */
  cancelled: RawCancelled[] | null
}

// The page is open to anyone, so data-api is asked at most once per day-key per 20 s.
// The Maps live on globalThis: Next bundles this module once for the page and once for
// the server actions, and logCancellation() (actions) must clear the page's cache.
const TTL_MS = 20_000
const SPACES_TTL_MS = 60_000
type Caches = { days: Map<string, { at: number; data: Promise<DayData> }>; spaces: { at: number; data: Promise<RawSpace[]> } | null }
const g = globalThis as typeof globalThis & { __foodtruckPublicCache?: Caches }
const caches: Caches = (g.__foodtruckPublicCache ??= { days: new Map(), spaces: null })
const cache = caches.days

/** The spaces are the same for every day: one query a minute, however many days are browsed. */
function loadSpaces(): Promise<RawSpace[]> {
  const hit = caches.spaces
  if (hit && Date.now() - hit.at < SPACES_TTL_MS) return hit.data
  const data = req<RawSpace[]>(`/items/spaces?fields=id,name,address,location,time_slots&limit=-1`)
  caches.spaces = { at: Date.now(), data }
  data.catch(() => { if (caches.spaces?.data === data) caches.spaces = null })
  return data
}

/** Raw rows for one day (plus the day before, for passes that run past midnight). */
export function loadDay(day: string): Promise<DayData> {
  const hit = cache.get(day)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data
  const data = fetchDay(day)
  cache.set(day, { at: Date.now(), data })
  data.catch(() => cache.delete(day)) // never cache a failure
  if (cache.size > 300) for (const [k, v] of cache) if (Date.now() - v.at > TTL_MS) cache.delete(k)
  return data
}

async function fetchDay(day: string): Promise<DayData> {
  const range = encodeURIComponent(`${addDays(day, -1)}T00:00:00,${day}T23:59:59`)
  const truck = "foodtruck.id,foodtruck.name,foodtruck.image"
  const [spaces, bookings, blocks, cancelled] = await Promise.all([
    loadSpaces(),
    req<RawBooking[]>(`/items/foodtruck_bookings?filter[start][_between]=${range}&fields=id,start,end,date_created,space,${truck}&sort=start&limit=-1`),
    req<any[]>(`/items/space_blocked_dates?filter[date][_eq]=${day}&filter[status][_neq]=archived&fields=space,date,time_slot,status&limit=-1`),
    req<RawCancelled[]>(`/items/${CANCELLED}?filter[start][_between]=${range}&fields=id,start,end,booked_at,cancelled_at,space,foodtruck_name,${truck}&limit=-1`).catch((e) => {
      console.error("Publik sida: avbokningsloggen kunde inte läsas:", e)
      return null
    }),
  ])
  return { spaces, bookings, blocks, cancelled }
}

type Named = { id: number | string; name?: string | null } | null
export type BookingSnapshot = { id: number | string; foodtruck: Named; space: Named; start: string; end: string; date_created?: string | null }

/** Write the cancelled booking to the log, as the user who cancelled. Never throws: a failed log write never stops a
 *  cancellation. */
export async function logCancellation(b: BookingSnapshot | null, anv: Anvandare): Promise<void> {
  if (!b) return
  try {
    await dataApi.createCancelledBooking({
      booking: Number(b.id),
      foodtruck: b.foodtruck?.id ?? null,
      space: b.space?.id ?? null,
      // names are stored too, so the history survives a deleted foodtruck or space
      foodtruck_name: b.foodtruck?.name ?? null,
      space_name: b.space?.name ?? null,
      start: b.start,
      end: b.end,
      // foodtruck_bookings.date_created is a naive UTC timestamp
      booked_at: b.date_created ? withZone(b.date_created) : null,
      cancelled_at: new Date().toISOString(),
      source: "app",
    }, anv)
    cache.clear()
  } catch (e) {
    console.error(`Avbokningslogg: kunde inte logga avbokningen av bokning ${b.id}:`, (e as Error).message)
  }
}
