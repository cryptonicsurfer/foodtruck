/**
 * Bokningsbekräftelsen (C2, konto specs/c2-foodtruck.md, L7 och C2-3). Förut ett flow i det gamla CMS:et ("Foodtruck
 * Bokningsbekräftelse"). Nu skickar appen mejlet själv efter en lyckad bokning, med SMTP och samma brevlåda som konto:s
 * kodmejl (send@).
 *
 * - Mottagaren är den inloggade (X-User-Email). F16 kräver att vagnen är den egna, så det är vagnens ägare.
 * - Ett misslyckat utskick stoppar aldrig bokningen. Det ger en rad `LARM: …` på stderr (larm-watch läser den).
 * - Taket: högst 20 mejl per användare och dygn och 200 per dygn för appen, eftersom brevlådan delas med kodmejlen.
 *   En loop eller en bugg får inte tömma sändkvoten och stoppa inloggningarna. Över taket: inget utskick och `LARM`.
 *   Räknarna ligger i minnet (en container, en process): en omstart nollställer dem. Det räcker för ett skydd mot
 *   loopar, och dygnet räknas i Stockholmstid.
 * - Mottagarlistan på staging (granskningen av PR 81, M6): FOODTRUCK_MEJL_TILLATNA, kommaseparerade adresser eller
 *   `@domän`. Läses bara när appen inte är prod. En adress utanför listan loggas (utan adressen) och får inget mejl.
 *   I prod vägrar appen starta med variabeln satt (lib/startkontroll.ts).
 * - Inga adresser i loggen, varken i LARM-raderna eller i de andra.
 *
 * Relativa importer med .ts: filen laddas också av proven (node --test).
 */
import { sendMail, smtpConfigFromEnv, type MailMessage, type SmtpConfig } from "./mejl/smtp.ts"
import { bokningHtml, SIDFOT, HALSNING, STYCKEN, type BokningsRader } from "./mejl/mail-html.ts"

/** Svar på bekräftelsen (t13). Tills Paul har valt en riktig brevlåda: avsändaradressen. */
export const SVARSADRESS = "send@falkenbergsnaringsliv.se"
import { arProd, PROD_URL } from "./startkontroll.ts"

export const TAK_PER_ANVANDARE = 20
export const TAK_APPEN = 200
const ZON = "Europe/Stockholm"

export type Bokning = {
  id: string | number
  foodtruck: string
  plats: { id: string | number; name: string; description?: string | null }
  start: string
  end: string
}

export type Utfall = "skickat" | "utanfor-listan" | "tak-anvandare" | "tak-appen" | "ingen-smtp" | "ingen-adress" | "fel"

export type Raknare = { dag: string; perAnvandare: Map<string, number>; appen: number }
export const nyRaknare = (): Raknare => ({ dag: "", perAnvandare: new Map(), appen: 0 })
const RAKNARE = nyRaknare()

export type Beroenden = {
  skicka?: (cfg: SmtpConfig, msg: MailMessage) => Promise<void>
  env?: Record<string, string | undefined>
  nu?: () => Date
  larm?: (rad: string) => void
  logg?: (rad: string) => void
  raknare?: Raknare
}

/** Datumet i Stockholm, yyyy-MM-dd. */
function dygn(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: ZON }).format(d)
}

/** Ett ögonblick med zon (Z eller +01:00) visas i Stockholmstid. En tid utan zon är redan lokal (så lagras bokningarna)
 *  och visas som den står. Det gamla flowet tog datumet i UTC, det rättas här. */
export function stockholm(tid: string): { datum: string; klocka: string } {
  if (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(tid)) {
    const d = new Date(tid)
    const delar = Object.fromEntries(
      new Intl.DateTimeFormat("sv-SE", { timeZone: ZON, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    )
    return { datum: `${delar.year}-${delar.month}-${delar.day}`, klocka: `${delar.hour}:${delar.minute}` }
  }
  return { datum: tid.slice(0, 10), klocka: tid.slice(11, 16) }
}

/** Ett yyyy-MM-dd som "måndag 1 juni 2026". */
function langtDatum(datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`)
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d)
}

/** Mottagarlistan. null = ingen lista (alla får mejl). Bara utanför prod. */
export function mottagarlista(env: Record<string, string | undefined>): string[] | null {
  if (arProd(env)) return null
  const lista = (env.FOODTRUCK_MEJL_TILLATNA ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
  return lista.length ? lista : null
}

export function tillaten(adress: string, lista: string[] | null): boolean {
  if (!lista) return true
  const a = adress.trim().toLowerCase()
  return lista.some((post) => (post.startsWith("@") ? a.endsWith(post) && a.indexOf("@") === a.length - post.length : a === post))
}

export function bokningsmejl(b: Bokning, appUrl: string): { subject: string; text: string; html: string; replyTo: string } {
  const start = stockholm(b.start)
  const slut = stockholm(b.end)
  const rader: BokningsRader = {
    foodtruck: b.foodtruck,
    plats: b.plats.name,
    platsUrl: `${appUrl.replace(/\/+$/, "")}/spaces/${encodeURIComponent(String(b.plats.id))}`,
    datum: langtDatum(start.datum),
    tid: `${start.klocka}–${slut.klocka}`,
    bokningsnummer: String(b.id),
    beskrivning: (b.plats.description ?? "").trim(),
  }
  const text = [
    "Bokningsbekräftelse",
    "",
    `Foodtruck: ${rader.foodtruck}`,
    `Plats: ${rader.plats} (${rader.platsUrl})`,
    `Datum: ${rader.datum}`,
    `Tid: ${rader.tid}`,
    `Bokningsnummer: ${rader.bokningsnummer}`,
    ...(rader.beskrivning ? ["", "Om platsen:", rader.beskrivning] : []),
    "",
    ...STYCKEN,
    "",
    ...HALSNING,
    "",
    SIDFOT,
  ].join("\n")
  return { subject: "Bokningsbekräftelse", text, html: bokningHtml(rader), replyTo: SVARSADRESS }
}

/** Skickar bekräftelsen. Kastar aldrig: utfallet kommer som svar, och felen som LARM-rader. */
export async function skickaBokningsbekraftelse(anv: { id: string; email: string }, b: Bokning, d: Beroenden = {}): Promise<Utfall> {
  const env = d.env ?? process.env
  const larm = d.larm ?? ((rad: string) => console.error(rad))
  const logg = d.logg ?? ((rad: string) => console.log(rad))
  const r = d.raknare ?? RAKNARE
  try {
    if (!anv.email || !anv.email.includes("@")) {
      larm(`LARM: foodtruck bokningsmejl: ingen adress för bokning ${b.id}, inget mejl skickat`)
      return "ingen-adress"
    }
    if (!tillaten(anv.email, mottagarlista(env))) {
      logg(`foodtruck bokningsmejl: mottagaren för bokning ${b.id} står inte i FOODTRUCK_MEJL_TILLATNA, inget mejl skickat`)
      return "utanfor-listan"
    }
    const cfg = smtpConfigFromEnv(env as NodeJS.ProcessEnv)
    if (!cfg) {
      larm(`LARM: foodtruck bokningsmejl: SMTP är inte inställt, bokning ${b.id} fick inget mejl`)
      return "ingen-smtp"
    }

    const idag = dygn((d.nu ?? (() => new Date()))())
    if (r.dag !== idag) {
      r.dag = idag
      r.perAnvandare.clear()
      r.appen = 0
    }
    const egna = r.perAnvandare.get(anv.id) ?? 0
    if (egna >= TAK_PER_ANVANDARE) {
      larm(`LARM: foodtruck bokningsmejl: taket ${TAK_PER_ANVANDARE} per användare och dygn är nått, bokning ${b.id} fick inget mejl`)
      return "tak-anvandare"
    }
    if (r.appen >= TAK_APPEN) {
      larm(`LARM: foodtruck bokningsmejl: taket ${TAK_APPEN} per dygn för appen är nått, bokning ${b.id} fick inget mejl`)
      return "tak-appen"
    }
    r.perAnvandare.set(anv.id, egna + 1)
    r.appen += 1

    const appUrl = env.APP_URL || PROD_URL
    const mejl = bokningsmejl(b, appUrl)
    await (d.skicka ?? sendMail)(cfg, { to: anv.email, ...mejl })
    return "skickat"
  } catch (e) {
    // Felet från SMTP-klienten innehåller steget och koden, aldrig adressen (lib/mejl/smtp.ts).
    larm(`LARM: foodtruck bokningsmejl: utskicket för bokning ${b.id} misslyckades: ${(e as Error).message}`)
    return "fel"
  }
}
