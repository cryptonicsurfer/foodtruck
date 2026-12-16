/**
 * Appens enda väg till datan (C2, konto specs/c2-foodtruck.md): data-api i läget konto, mot databasen foodtruck.
 *
 * - Inloggade anrop: `Authorization: Bearer da_foodtruck.…` (DATA_API_APPNYCKEL) och `X-User-Id` med användarens id.
 *   Id:t kommer bara ur lib/anvandare.ts (konto:s verifierade rubriker). Därför tar varje funktion en `Anvandare`, aldrig
 *   ett id som text. data-api frågar konto om rollen för id:t och tillämpar behörighetsfilen, och löser $CURRENT_USER.
 * - Anonyma anrop (bara /idag): varken Authorization eller X-User-Id. data-api ger då bara läsreglerna ur den publika
 *   policyn för foodtruck.
 *
 * Frågeformerna är desamma som appen använde förut, en mot en, och de är provade i data-api:s parity. Lägg inte till
 * en ny form utan ett parity-prov i data-api först.
 *
 * Relativa importer med .ts: filen laddas också av proven (node --test).
 */
import { findSlotBlock } from "./booking-rules.ts"
import type { Anvandare } from "./anvandare.ts"

interface ApiFel {
  errors?: { message?: string; extensions?: { code?: string } }[]
}

/** Mappen "foodtruck" i fillagret: den enda som läses anonymt (bilderna visas också för /idag). */
export const FOODTRUCK_FOLDER_ID = "d4d54e82-a2b2-4a96-babc-d44c4e9e55ec"

/** Foodtrucker-rollens id. Kontraktet mot data-api och konto P3: POST /users kräver det i `role`, och listan över
 *  foodtruckare utan vagn filtrerar på det (granskningen av PR 81, B3). Det enda stället i koden där id:t står. */
export const FOODTRUCKER_ROLL_ID = "678efff4-6582-41a5-8b5d-e197dac5ae73"

/** Ett fel från data-api, med statuskoden kvar (409 för en plats med bokningar, 403 för en regel som säger nej). */
export class DataApiFel extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = "DataApiFel"
    this.status = status
  }
}

function bas(): string {
  const u = process.env.DATA_API_URL
  if (!u) throw new Error("DATA_API_URL saknas")
  return u.replace(/\/+$/, "")
}

function appnyckel(): string {
  const k = process.env.DATA_API_APPNYCKEL
  if (!k) throw new Error("DATA_API_APPNYCKEL saknas")
  return k
}

/** Rubrikerna för ett anrop som användaren. */
function som(anv: Anvandare, json = true): Record<string, string> {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    Authorization: `Bearer ${appnyckel()}`,
    "X-User-Id": anv.id.toLowerCase(),
  }
}

/** Ett segment i en väg (id:n är tal eller UUID, men inget annat får ändra vägen). */
const seg = (v: string | number) => encodeURIComponent(String(v))

function felText(status: number): string {
  if (status === 401) return "Not authenticated"
  if (status === 403) return "You don't have permission to access this resource"
  if (status === 404) return "The requested resource was not found"
  if (status === 409) return "Conflict"
  if (status === 429) return "Too many requests, please try again later"
  if (status >= 500) return "Server error, please try again later"
  return `Request failed (${status})`
}

async function anrop<T>(endpoint: string, init: RequestInit, rubriker: Record<string, string>): Promise<T> {
  const response = await fetch(`${bas()}${endpoint}`, {
    ...init,
    headers: { ...rubriker, ...((init.headers as Record<string, string>) ?? {}) },
    cache: "no-store",
  })
  if (!response.ok) {
    let message: string | undefined
    try {
      message = ((await response.json()) as ApiFel).errors?.[0]?.message
    } catch {
      // ingen json i felet
    }
    // Vägen utan frågesträng: frågesträngen kan bära värden ur formulär.
    console.error(`data-api: ${init.method ?? "GET"} ${endpoint.split("?")[0]} gav ${response.status}`)
    throw new DataApiFel(message || felText(response.status), response.status)
  }
  const contentType = response.headers.get("content-type")
  if (contentType && contentType.includes("application/json")) {
    const text = await response.text()
    return text ? (JSON.parse(text) as T) : ({} as T)
  }
  return {} as T
}

function get<T>(endpoint: string, anv: Anvandare) {
  return anrop<T>(endpoint, {}, som(anv))
}
function skriv<T>(method: "POST" | "PATCH" | "DELETE", endpoint: string, anv: Anvandare, body?: unknown) {
  return anrop<T>(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, som(anv))
}

/** Anonymt anrop (bara /idag och dess cache i lib/public-data.ts). Ingen nyckel, inget id. */
export async function anonymt<T>(endpoint: string, signal?: AbortSignal): Promise<T> {
  const svar = await anrop<{ data: T }>(endpoint, { ...(signal ? { signal } : {}) }, { "Content-Type": "application/json" })
  return svar.data
}

export const dataApi = {
  async getFoodTrucks(anv: Anvandare) {
    return get<{ data: any[] }>("/items/foodtrucks", anv)
  },

  async getFoodTruck(id: string, anv: Anvandare) {
    return get<{ data: any }>(`/items/foodtrucks/${seg(id)}`, anv)
  },

  /** Den egna vagnen: data-api löser $CURRENT_USER ur X-User-Id. */
  async getFoodTruckByUser(anv: Anvandare) {
    return get<{ data: any[] }>(`/items/foodtrucks?filter[user][_eq]=$CURRENT_USER`, anv)
  },

  async updateFoodTruck(id: string, data: any, anv: Anvandare) {
    return skriv<{ data: any }>("PATCH", `/items/foodtrucks/${seg(id)}`, anv, data)
  },

  async updateSpace(id: string, data: any, anv: Anvandare) {
    return skriv<{ data: any }>("PATCH", `/items/spaces/${seg(id)}`, anv, data)
  },

  async createSpace(data: any, anv: Anvandare) {
    return skriv<{ data: any }>("POST", `/items/spaces`, anv, data)
  },

  async deleteSpace(id: string, anv: Anvandare) {
    return skriv<{ data: any }>("DELETE", `/items/spaces/${seg(id)}`, anv)
  },

  /** Uppladdning, alltid till mappen foodtruck (den enda som läses anonymt). Fälten ska komma före filen i kroppen. */
  async uploadFile(formData: FormData, anv: Anvandare) {
    const file = formData.get("file")
    if (!file) throw new Error("Ingen fil i uppladdningen")
    const body = new FormData()
    body.append("folder", FOODTRUCK_FOLDER_ID)
    body.append("file", file)
    // Ingen Content-Type: fetch sätter multipart-gränsen själv.
    return anrop<{ data: any }>("/files", { method: "POST", body }, som(anv, false))
  },

  /** Varje plats med alla fält (också address och aliases), för assistenten. */
  async getAllSpaces(anv: Anvandare) {
    return get<{ data: any[] }>("/items/spaces?fields=*&sort=name&limit=-1", anv)
  },

  async getSpaces(anv: Anvandare) {
    return get<{ data: any[] }>("/items/spaces?fields=*,time_slots.*", anv)
  },

  async getSpacesWithBookings(startDate: string, endDate: string, anv: Anvandare) {
    const s = encodeURIComponent(startDate)
    const e = encodeURIComponent(endDate)
    return get<{ data: any[] }>(
      `/items/spaces?fields=*,bookings.*,bookings.foodtruck.*&filter[bookings][start][_between]=[${s},${e}]`,
      anv,
    )
  },

  async getSpace(id: string, anv: Anvandare) {
    return get<{ data: any }>(`/items/spaces/${seg(id)}?fields=*,time_slots.*`, anv)
  },

  async getBookings(anv: Anvandare) {
    return get<{ data: any[] }>("/items/foodtruck_bookings", anv)
  },

  /** limit=-1: utan den ger servern högst 100 rader, och hela dagar försvann ur långa intervall. */
  async getBookingsForDateRange(startDate: string, endDate: string, anv: Anvandare) {
    const s = encodeURIComponent(startDate)
    const e = encodeURIComponent(endDate)
    return get<{ data: any[] }>(
      `/items/foodtruck_bookings?filter[start][_between]=[${s},${e}]&fields=*,space.*,foodtruck.*&sort=start&limit=-1`,
      anv,
    )
  },

  async getFoodTruckBookings(foodTruckId: string, anv: Anvandare) {
    return get<{ data: any[] }>(
      `/items/foodtruck_bookings?filter[foodtruck][_eq]=${seg(foodTruckId)}&sort=start&fields=*,space.*,foodtruck.*`,
      anv,
    )
  },

  /** En bokning med vagn och plats, läst före avbokningen: för F46 och för avbokningsloggen. */
  async getBookingSnapshot(id: string, anv: Anvandare) {
    return get<{ data: any }>(
      `/items/foodtruck_bookings/${seg(id)}?fields=id,foodtruck.id,foodtruck.name,space.id,space.name,start,end,date_created`,
      anv,
    )
  },

  async getBookingRules(anv: Anvandare) {
    return get<{ data: any }>("/items/foodtruck_rules", anv)
  },

  /** Bokningar på samma plats som överlappar: börjar före vårt slut och slutar efter vår start. */
  async checkOverlappingBookings(spaceId: string | number, start: string, end: string, anv: Anvandare): Promise<{ data: any[] }> {
    const s = encodeURIComponent(start)
    const e = encodeURIComponent(end)
    return get<{ data: any[] }>(
      `/items/foodtruck_bookings?filter[space][_eq]=${seg(spaceId)}&filter[start][_lt]=${e}&filter[end][_gt]=${s}&fields=id,foodtruck.name,start,end`,
      anv,
    )
  },

  async createBooking(bookingData: { foodtruck: string | number; space: string | number; start: string; end: string }, anv: Anvandare) {
    return skriv<{ data: any }>("POST", "/items/foodtruck_bookings", anv, bookingData)
  },

  async deleteBooking(id: string, anv: Anvandare) {
    return skriv<void>("DELETE", `/items/foodtruck_bookings/${seg(id)}`, anv)
  },

  /** Avbokningsloggen skrivs av den som avbokar (C2-4). Foodtruckare bara för den egna vagnen (regeln i data-api). */
  async createCancelledBooking(row: Record<string, unknown>, anv: Anvandare) {
    return skriv<{ data: any }>("POST", "/items/foodtruck_cancelled_bookings?fields=id", anv, row)
  },

  // ---- admin (Head of Foodtruck). Appen prövar rollen själv först (kravAdmin, F45), data-api prövar den igen.

  async getAllFoodTrucksWithUsers(anv: Anvandare) {
    return get<{ data: any[] }>("/items/foodtrucks?fields=*,user.id,user.email,user.first_name,user.last_name,bookings.id", anv)
  },

  async setFoodTruckActive(id: string, active: boolean, anv: Anvandare) {
    return skriv<{ data: any }>("PATCH", `/items/foodtrucks/${seg(id)}`, anv, { active })
  },

  async deleteFoodTruck(id: string, anv: Anvandare) {
    return skriv<void>("DELETE", `/items/foodtrucks/${seg(id)}`, anv)
  },

  /** limit=-1: utan den kom bara 100 av 500+ spärrar, och de nyaste försvann ur admin och bokningen. */
  async getSpaceBlockedDates(anv: Anvandare) {
    return get<{ data: any[] }>(
      "/items/space_blocked_dates?fields=*,space.id,space.name&filter[status][_neq]=archived&sort=date&limit=-1",
      anv,
    )
  },

  /** Är platsen spärrad det datumet för passet? Samma regel som i gränssnittet (lib/booking-rules.ts). */
  async isSpaceBlocked(spaceId: string, date: string, timeSlot: "morning" | "evening", anv: Anvandare) {
    const response = await get<{ data: any[] }>(
      `/items/space_blocked_dates?fields=*&filter[space][_eq]=${seg(spaceId)}&filter[date][_eq]=${encodeURIComponent(date)}&filter[status][_neq]=archived`,
      anv,
    )
    return findSlotBlock(response.data, spaceId, date, timeSlot)
  },

  async createSpaceBlockedDate(data: { space: number; date: string; time_slot: "morning" | "evening" | "all_day"; reason?: string }, anv: Anvandare) {
    return skriv<{ data: any }>("POST", "/items/space_blocked_dates", anv, { ...data, status: "published" })
  },

  async deleteSpaceBlockedDate(id: string, anv: Anvandare) {
    return skriv<void>("DELETE", `/items/space_blocked_dates/${seg(id)}`, anv)
  },

  async updateBookingRules(data: { maximum_future_bookings?: number; maximum_days_ahead?: number; last_minute_booking_hours?: number; guidelines_url?: string }, anv: Anvandare) {
    return skriv<{ data: any }>("PATCH", "/items/foodtruck_rules", anv, data)
  },

  /** Foodtruckare utan vagn: först vagnarnas användare, sedan /users med Foodtrucker-rollen utom dem. */
  async getUsersWithoutFoodTruck(anv: Anvandare) {
    const foodTrucks = await get<{ data: { user: string }[] }>("/items/foodtrucks?fields=user", anv)
    const usedUserIds = foodTrucks.data.map((ft) => ft.user).filter(Boolean)
    let url = `/users?fields=id,email,first_name,last_name&filter[role][_eq]=${FOODTRUCKER_ROLL_ID}`
    if (usedUserIds.length > 0) url += `&filter[id][_nin]=${usedUserIds.map(seg).join(",")}`
    return get<{ data: any[] }>(url, anv)
  },

  /** Ett konto för en foodtruckare. data-api skickar det till konto P3 (POST /intern/users), som skapar ett externt
   *  konto med rollen Foodtrucker, och speglar det i users. Inget lösenord och inget mejl: foodtruckaren loggar in med
   *  en kod från konto. */
  async createFoodTruckUser(data: { email: string; first_name: string; last_name: string }, anv: Anvandare) {
    return skriv<{ data: any }>("POST", "/users", anv, {
      email: data.email,
      first_name: data.first_name,
      last_name: data.last_name,
      role: FOODTRUCKER_ROLL_ID,
    })
  },

  async createFoodTruck(data: { name: string; description?: string; user: string; active?: boolean }, anv: Anvandare) {
    return skriv<{ data: any }>("POST", "/items/foodtrucks", anv, { ...data, active: data.active ?? true })
  },

  /** Tar bort Foodtrucker-rollen (data-api → konto P3 DELETE /intern/users/<id>). Kontot i konto raderas aldrig, och
   *  raden i users står kvar (bokningar pekar på den). Bara konton med Foodtrucker-rollen. */
  async deleteFoodTruckUser(userId: string, anv: Anvandare) {
    const user = await get<{ data: { role: string } }>(`/users/${seg(userId)}?fields=role`, anv)
    if (user.data.role !== FOODTRUCKER_ROLL_ID) {
      throw new Error("Kan endast ta bort användare med Foodtrucker-rollen")
    }
    return skriv<void>("DELETE", `/users/${seg(userId)}`, anv)
  },

  // ---- dokument

  async getDocuments(anv: Anvandare) {
    return get<{ data: any[] }>("/items/documents?fields=*,file.*&filter[status][_eq]=published&sort=sort", anv)
  },

  async getDocumentsAdmin(anv: Anvandare) {
    return get<{ data: any[] }>("/items/documents?fields=*,file.*&filter[status][_neq]=archived&sort=sort", anv)
  },

  async createDocument(data: { title: string; description?: string; link_type: "url" | "file"; url?: string; file?: string; status?: string }, anv: Anvandare) {
    return skriv<{ data: any }>("POST", "/items/documents", anv, { ...data, status: data.status || "published" })
  },

  async updateDocument(id: string, data: { title?: string; description?: string; link_type?: "url" | "file"; url?: string; file?: string; status?: string; sort?: number }, anv: Anvandare) {
    return skriv<{ data: any }>("PATCH", `/items/documents/${seg(id)}`, anv, data)
  },

  async deleteDocument(id: string, anv: Anvandare) {
    return skriv<void>("DELETE", `/items/documents/${seg(id)}`, anv)
  },

  // ---- assistentens förslagslogg (foodtruck_assistant_actions), med Head of Foodtrucks eget id (C2-4)

  async logGet<T>(endpoint: string, anv: Anvandare) {
    return (await get<{ data: T }>(endpoint, anv)).data
  },
  async logWrite<T>(method: "POST" | "PATCH", endpoint: string, body: unknown, anv: Anvandare) {
    return (await skriv<{ data: T }>(method, endpoint, anv, body)).data
  },
}
