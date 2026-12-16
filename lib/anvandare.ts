// Vem är inloggad (C2, konto specs/c2-foodtruck.md). Inloggningen sker i konto: Caddy frågar konto (forward_auth), och
// konto skickar X-User-* med en signatur (X-Konto-Sig, HMAC med KONTO_APPNYCKEL över app, metod, väg och tid, 60 s).
// Appen har ingen egen inloggning, inga egna kakor och inga egna sessioner.
//
// Signaturen prövas på två ställen (granskningen av PR 81, M1 och M2):
//   middleware.ts  före varje sida och varje anrop, utom de publika vägarna (lib/publika.ts).
//   inloggad()     här, först i varje server action och route handler, innan något anrop görs mot data-api. En server
//                  action väljs efter rubriken Next-Action och inte efter vägen, så en POST /idag med ett action-id når
//                  action-koden utan att middleware har prövat något. Därför prövar inloggad() signaturen själv.
//
// En server action vet inte sin väg. middleware.ts skriver därför metoden och den råa vägen i x-foodtruck-metod och
// x-foodtruck-vag, med x-foodtruck-intern (en HMAC över båda med KONTO_APPNYCKEL) som visar att det var middleware som
// skrev dem. Inkommande x-foodtruck-* tas bort i middleware. Utan giltig x-foodtruck-intern: 401.
//
// Det här är den enda källan till X-User-Id mot data-api (lib/data-api.ts). Id:t kommer aldrig ur en kropp, en
// frågesträng eller ett argument från assistentens modell. Rubrikerna loggas aldrig (en signatur kan spelas upp igen inom
// 60 s mot samma metod och väg).
//
// Relativa importer med .ts: filen laddas också av proven (node --test).
import { createHmac, timingSafeEqual } from "node:crypto"
import { headers } from "next/headers.js"
import { identitet } from "./konto-klient.ts"

export const APP = "foodtruck"
/** Rollerna som konto skickar i X-User-Role, exakt (inget namnbyte, C2-5). Admin i appen = Head of Foodtruck. */
export const ADMIN_ROLL = "Head of Foodtruck"
export const FOODTRUCKER_ROLL = "Foodtrucker"
export type Roll = typeof ADMIN_ROLL | typeof FOODTRUCKER_ROLL

export type Anvandare = {
  id: string
  email: string
  name: string
  roll: Roll
  typ: "kommun" | "extern"
  admin: boolean
}

/** 401: ingen giltig signatur. 403: inloggad men inte admin. */
export class Nekad extends Error {
  status: 401 | 403
  constructor(status: 401 | 403) {
    // Samma texter som appen gav förut, så att sidornas felhantering känner igen dem.
    super(status === 401 ? "Not authenticated" : "Unauthorized")
    this.name = "Nekad"
    this.status = status
  }
}

export function appnyckel(): string {
  const k = process.env.KONTO_APPNYCKEL ?? ""
  if (!/^[0-9a-f]{64}$/.test(k)) throw new Error("KONTO_APPNYCKEL saknas eller är inte 64 hextecken (gemener)")
  return k
}

type Rubrik = (namn: string) => string | null | undefined

/** Kärnan: konto:s rubriker → användaren, eller null. `raVag` är vägen som den kom på nätet, med %-kodningen kvar.
 *  Bara de två rollerna släpps in. Tjänstekonton har ingen roll i foodtruck och släpps aldrig in. */
export function ur_rubriker(rubrik: Rubrik, metod: string, raVag: string, nu?: number): Anvandare | null {
  const i = identitet(rubrik, metod, raVag, APP, appnyckel(), nu)
  if (!i || i.typ === "tjanst") return null
  if (i.role !== ADMIN_ROLL && i.role !== FOODTRUCKER_ROLL) return null
  return { id: i.id, email: i.email, name: i.name, roll: i.role as Roll, typ: i.typ, admin: i.role === ADMIN_ROLL }
}

/** Vägen med %-kodningen kvar, som konto signerade den. `new URL(req.url).pathname` avkodar inte. */
export function raVag(req: Request): string {
  return new URL(req.url).pathname
}

// --- middleware → server actions: metoden och vägen -------------------------------------------------------------

export const INTERNA = {
  metod: "x-foodtruck-metod",
  vag: "x-foodtruck-vag",
  intern: "x-foodtruck-intern",
} as const

/** HMAC över metod och väg med KONTO_APPNYCKEL. Bara middleware (och den som har nyckeln) kan räkna fram den. */
export function internVarde(metod: string, vag: string): string {
  return createHmac("sha256", Buffer.from(appnyckel(), "hex"))
    .update(`foodtruck x-foodtruck-intern v1\n${metod.toUpperCase()}\n${vag}`, "utf8")
    .digest("base64url")
}

export function interna_rubriker(metod: string, vag: string): Record<string, string> {
  return { [INTERNA.metod]: metod.toUpperCase(), [INTERNA.vag]: vag, [INTERNA.intern]: internVarde(metod, vag) }
}

/** Metoden och vägen som middleware skrev, eller null om x-foodtruck-intern saknas eller inte stämmer. */
export function metod_och_vag(rubrik: Rubrik): { metod: string; vag: string } | null {
  const metod = rubrik(INTERNA.metod) ?? ""
  const vag = rubrik(INTERNA.vag) ?? ""
  if (!/^[A-Z]{3,7}$/.test(metod) || !vag.startsWith("/")) return null
  const vantad = Buffer.from(internVarde(metod, vag))
  const fatt = Buffer.from(rubrik(INTERNA.intern) ?? "")
  if (fatt.length !== vantad.length || !timingSafeEqual(fatt, vantad)) return null
  return { metod, vag }
}

/** Användaren ur ett anrops rubriker, eller Nekad(401). Prövar konto:s signatur själv över metod, väg och tid. */
export function fran_rubriker(rubrik: Rubrik, nu?: number): Anvandare {
  const mv = metod_och_vag(rubrik)
  if (!mv) throw new Nekad(401)
  const anv = ur_rubriker(rubrik, mv.metod, mv.vag, nu)
  if (!anv) throw new Nekad(401)
  return anv
}

/** Först i varje server action och route handler. Kastar Nekad(401) utan giltig signatur. */
export async function inloggad(): Promise<Anvandare> {
  const h = await headers()
  return fran_rubriker((n) => h.get(n))
}

/** Först i varje admin-åtgärd (F45). Kastar Nekad(401) utan signatur och Nekad(403) utan rollen Head of Foodtruck. */
export async function kravAdmin(): Promise<Anvandare> {
  const anv = await inloggad()
  if (!anv.admin) throw new Nekad(403)
  return anv
}
