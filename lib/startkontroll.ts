// Det som prövas när servern startar (instrumentation.ts), så att ett fel syns i docker logs direkt och inte vid första
// anropet (C2, konto specs/c2-foodtruck.md). Ren funktion utan beroenden → testbar med node --test.

export const PROD_URL = "https://foodtruck.businessfalkenberg.se"

/** Formen på appnyckeln mot data-api: `da_foodtruck.` och 43 tecken base64url (32 byte). */
export const DATA_API_NYCKEL = /^da_foodtruck\.[A-Za-z0-9_-]{43}$/

/** Felen som stoppar starten. En tom lista: appen får starta. Värdena skrivs aldrig ut, bara namnen. */
export function startfel(env: Record<string, string | undefined>): string[] {
  const fel: string[] = []
  if (!/^[0-9a-f]{64}$/.test(env.KONTO_APPNYCKEL ?? "")) {
    fel.push("KONTO_APPNYCKEL saknas eller är inte 64 hextecken (gemener)")
  }
  if (!DATA_API_NYCKEL.test(env.DATA_API_APPNYCKEL ?? "")) {
    fel.push("DATA_API_APPNYCKEL saknas eller har inte formen da_foodtruck.<43 tecken>")
  }
  try {
    const u = new URL(env.DATA_API_URL ?? "")
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error()
  } catch {
    fel.push("DATA_API_URL saknas eller är ingen http(s)-adress")
  }
  // Mottagarlistan för bokningsmejlet gäller bara staging (granskningen av PR 81, M6). I prod vägrar appen starta med
  // den satt, så att en kvarglömd rad inte tyst stoppar mejlen till riktiga foodtruckare. Utanför prod vägrar appen
  // starta utan den (granskningen av foodtruck #24, B2): en bortglömd rad i .env.staging skulle annars skicka mejl till
  // riktiga adresser. konto gör samma sak när SMTP är inställt.
  const lista = (env.FOODTRUCK_MEJL_TILLATNA ?? "").trim() !== ""
  if (arProd(env)) {
    if (lista) fel.push("FOODTRUCK_MEJL_TILLATNA är satt i prod (APP_URL är prods adress). Den får bara finnas på staging")
  } else if (!lista) {
    fel.push("FOODTRUCK_MEJL_TILLATNA saknas eller är tom utanför prod (APP_URL är inte prods adress). Utanför prod krävs listan")
  }
  return fel
}

const PROD_VARD = new URL(PROD_URL).hostname

/**
 * Är det prod? Värdnamnet ur APP_URL, i gemener (URL gör det), jämförs med prods. Schema, port, sökväg och ett
 * avslutande snedstreck spelar ingen roll (granskningen av foodtruck #24, Skriv upp 3): `http://Foodtruck.…/` är prod.
 * En APP_URL som inte går att läsa är inte prod, och då krävs mottagarlistan.
 */
export function arProd(env: Record<string, string | undefined>): boolean {
  const v = (env.APP_URL ?? "").trim()
  try {
    return new URL(v).hostname.replace(/\.$/, "") === PROD_VARD
  } catch {
    return v.toLowerCase().replace(/\/+$/, "") === PROD_URL
  }
}
