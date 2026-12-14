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
  // den satt, så att en kvarglömd rad inte tyst stoppar mejlen till riktiga foodtruckare.
  if ((env.FOODTRUCK_MEJL_TILLATNA ?? "").trim() !== "" && arProd(env)) {
    fel.push("FOODTRUCK_MEJL_TILLATNA är satt i prod (APP_URL är prods adress). Den får bara finnas på staging")
  }
  return fel
}

export function arProd(env: Record<string, string | undefined>): boolean {
  return (env.APP_URL ?? "").replace(/\/+$/, "") === PROD_URL
}
