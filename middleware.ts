// Next 15.5:s middleware, körd i Node (C2, konto specs/c2-foodtruck.md, granskningen av PR 81 M1). Filen heter
// middleware.ts: proxy.ts är Next 16 och läses inte av Next 15, och då hade appen byggts utan fel men utan skydd.
//   1. Alla inkommande x-foodtruck-* tas bort. De är middlewares egna och får aldrig komma utifrån.
//   2. Metoden och den råa vägen skrivs i x-foodtruck-metod och x-foodtruck-vag, med x-foodtruck-intern (HMAC), så att
//      inloggad() i lib/anvandare.ts kan pröva konto:s signatur själv i varje server action (M2).
//   3. En publik väg (lib/publika.ts) släpps igenom utan att signaturen prövas. Undantag: en server action (rubriken
//      Next-Action, vilken metod som helst) på en publik väg kräver signatur, annars 401 (t21). Next kör en action på
//      vilken sida som helst, och lib/anvandare.ts svarar då med 401 inuti en HTTP 200: spärren här ger 401 före all appkod.
//   4. Allt annat kräver en giltig signatur från konto med rollen Head of Foodtruck eller Foodtrucker. Utan den: 401,
//      ingen omdirigering. konto:s forward_auth har redan skickat en webbläsare utan session till inloggningen, så den
//      som kommer hit utan signatur har gått förbi Caddy.
// next/server.js (inte next/server): samma modul, men så går filen att ladda i proven (node --test).
import { NextRequest, NextResponse } from "next/server.js"
import { publik } from "./lib/publika.ts"
import { interna_rubriker, raVag, ur_rubriker } from "./lib/anvandare.ts"

const SIDA_401 = `<!doctype html><html lang="sv"><meta charset="utf-8"><title>Ej inloggad</title>
<body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem">
<h1>Ej inloggad</h1><p>Ladda om sidan för att logga in, eller öppna <a href="/">startsidan</a>.</p></body></html>`

export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers)
  for (const namn of [...headers.keys()]) if (namn.toLowerCase().startsWith("x-foodtruck-")) headers.delete(namn)

  const vag = raVag(req)
  for (const [k, v] of Object.entries(interna_rubriker(req.method, vag))) headers.set(k, v)

  const action = req.headers.has("next-action")
  if (publik(vag) && !action) return NextResponse.next({ request: { headers } })

  const anv = ur_rubriker((n) => req.headers.get(n), req.method, vag)
  if (!anv) {
    if (vag.toLowerCase().startsWith("/api/") || action) {
      return NextResponse.json({ error: "Inte inloggad" }, { status: 401 })
    }
    return new NextResponse(SIDA_401, { status: 401, headers: { "content-type": "text/html; charset=utf-8" } })
  }
  return NextResponse.next({ request: { headers } })
}

export const config = {
  // Node-körningen i middleware är stabil från Next 15.5. node:crypto behövs för signaturen.
  runtime: "nodejs",
  // Allt utom byggets statiska filer. Också /_next/image, /favicon.ico och vägar med punkt går genom middleware.
  matcher: ["/((?!_next/static/).*)"],
}
