// De publika vägarna (C2, konto specs/c2-foodtruck.md, "De publika vägarna"). Samma lista står i Caddy-blocket för
// foodtruck. och foodtruck-staging. Allt som inte står här kräver konto:s signatur i middleware.ts.
//
// Listan säger vad som är publikt, så matchningen är snäv: den råa vägen (med %-kodningen kvar, som den kom på nätet)
// ska se ut exakt så här. En variant med stora bokstäver, %-kodning, dubbla snedstreck eller ".." är inte publik och
// kräver inloggning: /IDAG, /%69dag, //idag och /idag%2f..%2fadmin ger 401.
//
// /lankar och /_next/image är INTE publika (/lankar var inloggad förut, och bilderna går genom /assets till data-api).
// /assets/* går aldrig till appen: Caddy skickar dem till data-api. Därför står den inte här.
//
// En publik väg är inget skydd för server actions: inloggad() i lib/anvandare.ts prövar signaturen själv (t21).
// Bara ren TS utan beroenden → testbar med node --test.

/** Exakta vägar. */
export const PUBLIKA_EXAKTA = ["/idag", "/favicon.ico", "/robots.txt"] as const

/** Statiska filer med ett känt prefix: ett enda segment, bara bokstäver, siffror, punkt, bindestreck och understreck. */
const STATISKA = /^\/(?:icon|apple-touch-icon|manifest)[A-Za-z0-9._-]*$/

/** Byggets filer. Middleware körs inte där (matchern i middleware.ts), men funktionen ska säga samma sak som Caddy. */
const NEXT_STATIC = /^\/_next\/static\/[A-Za-z0-9._~%/-]+$/

export function publik(raVag: string): boolean {
  if ((PUBLIKA_EXAKTA as readonly string[]).includes(raVag)) return true
  if (STATISKA.test(raVag)) return true
  if (NEXT_STATIC.test(raVag)) {
    // Ingen väg ut ur mappen, varken rakt eller %-kodat.
    return !/\/\/|\.\.|%2e|%2f|%5c/i.test(raVag)
  }
  return false
}
