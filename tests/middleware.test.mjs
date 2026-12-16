// middleware.ts och lib/publika.ts (C2, konto specs/c2-foodtruck.md, "De publika vägarna", granskningen av PR 81 M1).
// Ett prov per publik väg, och vägar som försöker smita förbi listan med %-kodning, // och stora bokstäver.
import { test } from "node:test"
import assert from "node:assert/strict"
import { NextRequest } from "next/server.js"
import { AGARE, konto, sattMiljo } from "./hjalp.mjs"

sattMiljo()
const { middleware, config } = await import("../middleware.ts")
const { PUBLIKA_EXAKTA, publik } = await import("../lib/publika.ts")
const { INTERNA, metod_och_vag } = await import("../lib/anvandare.ts")

const anrop = (vag, { metod = "GET", rubriker = {} } = {}) =>
  middleware(new NextRequest(`https://ft.example${vag}`, { method: metod, headers: { host: "ft.example", ...rubriker } }))
/** Släpptes anropet vidare? NextResponse.next() har status 200 och x-middleware-next. */
const vidare = (r) => r.status === 200 && r.headers.get("x-middleware-next") === "1"
/** Rubriken som middleware satte på anropet till appen. */
const till_appen = (r, namn) => r.headers.get(`x-middleware-request-${namn}`)

test("filen heter middleware.ts och körs i Node, på allt utom _next/static", () => {
  assert.equal(config.runtime, "nodejs")
  assert.deepEqual(config.matcher, ["/((?!_next/static/).*)"])
  const re = new RegExp(`^${config.matcher[0]}$`)
  for (const v of ["/", "/idag", "/admin", "/_next/image", "/favicon.ico", "/lankar", "/api/admin-assistant"]) assert.ok(re.test(v), v)
  assert.ok(!re.test("/_next/static/chunks/main.js"))
})

test("listan i lib/publika.ts är den i specen", () => {
  assert.deepEqual([...PUBLIKA_EXAKTA], ["/idag", "/favicon.ico", "/robots.txt"])
})

const PUBLIKA = ["/idag", "/favicon.ico", "/robots.txt", "/icon.png", "/icon-192.png", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/manifest.json", "/manifest.webmanifest"]
for (const vag of PUBLIKA) {
  test(`publik utan signatur släpps igenom: ${vag}`, () => {
    assert.equal(publik(vag), true, vag)
    assert.ok(vidare(anrop(vag)), vag)
  })
}

test("_next/static räknas som publik i listan, men inte med väg ut ur mappen", () => {
  assert.equal(publik("/_next/static/chunks/app/spaces/%5Bid%5D/page-abc.js"), true)
  for (const v of ["/_next/static/../admin", "/_next/static/%2e%2e/admin", "/_next/static/x%2f..%2fadmin", "/_next/static//x", "/_next/static/%5c..%5cadmin"]) {
    assert.equal(publik(v), false, v)
  }
})

const SKYDDADE = [
  "/", "/admin", "/booking", "/dashboard", "/lankar", "/_next/image", "/spaces", "/spaces/1", "/foodtrucks",
  "/api/admin-assistant", "/api/admin-assistant/status", "/login", "/idag/", "/idagx", "/idag.json",
  // försök att smita förbi listan
  "/IDAG", "/Idag", "/%69dag", "/%49DAG", "//idag", "/idag%2f..%2fadmin", "/idag%2F", "/FAVICON.ICO", "/favicon.ico/x",
  "/icon/../admin", "/icon%2f..%2fadmin", "/manifest/x", "/robots.txt%00", "/_next/IMAGE", "/%5fnext/image", "/LANKAR",
]
for (const vag of SKYDDADE) {
  test(`skyddad utan signatur ger 401: ${vag}`, () => {
    // URL-parsern tar bort ".." före middleware; då ska resultatet ändå vara skyddat.
    const r = anrop(vag)
    assert.equal(r.status, 401, vag)
  })
}

test("en fel signatur, eller en för en annan väg, ger 401", () => {
  const h = konto("GET", "/admin")
  assert.equal(anrop("/admin", { rubriker: { ...h, "X-Konto-Sig": "fel" } }).status, 401)
  assert.equal(anrop("/booking", { rubriker: h }).status, 401)
  assert.equal(anrop("/admin", { metod: "POST", rubriker: h }).status, 401)
  assert.equal(anrop("/admin", { rubriker: { ...h, "X-User-Id": AGARE.id } }).status, 401)
  assert.equal(anrop("/admin", { rubriker: konto("GET", "/admin", { app: "crm" }) }).status, 401)
})

test("API och server actions får JSON, sidor en kort sida, ingen omdirigering", async () => {
  assert.deepEqual(await anrop("/api/admin-assistant", { metod: "POST" }).json(), { error: "Inte inloggad" })
  assert.deepEqual(await anrop("/booking", { metod: "POST", rubriker: { "Next-Action": "abc" } }).json(), { error: "Inte inloggad" })
  const sida = anrop("/admin")
  assert.match(sida.headers.get("content-type"), /text\/html/)
  assert.equal(sida.headers.get("location"), null)
})

test("en giltig signatur släpps igenom, med metod och väg till inloggad()", () => {
  const r = anrop("/booking", { metod: "POST", rubriker: konto("POST", "/booking", { p: AGARE }) })
  assert.ok(vidare(r))
  assert.equal(till_appen(r, INTERNA.metod), "POST")
  assert.equal(till_appen(r, INTERNA.vag), "/booking")
  assert.ok(metod_och_vag((n) => till_appen(r, n)))
})

test("vägen skickas rå, med %-kodningen kvar, som konto signerade den", () => {
  const vag = "/spaces/%31"
  const r = anrop(vag, { rubriker: konto("GET", vag) })
  assert.ok(vidare(r))
  assert.equal(till_appen(r, INTERNA.vag), vag)
})

test("inkommande x-foodtruck-* tas bort och skrivs om, också på en publik väg", () => {
  const r = anrop("/idag", { metod: "POST", rubriker: { "x-foodtruck-vag": "/booking", "x-foodtruck-metod": "GET", "x-foodtruck-intern": "falsk", "x-foodtruck-annat": "x" } })
  assert.ok(vidare(r))
  assert.equal(till_appen(r, INTERNA.vag), "/idag")
  assert.equal(till_appen(r, INTERNA.metod), "POST")
  assert.notEqual(till_appen(r, INTERNA.intern), "falsk")
  assert.equal(till_appen(r, "x-foodtruck-annat"), null)
})

// t21 (konto specs/c2-foodtruck.md): Next kör en server action på vilken sida som helst, också en publik.
for (const vag of ["/idag", "/favicon.ico", "/robots.txt", "/manifest.json", "/_next/static/chunks/main.js"]) {
  test(`server action på en publik väg utan signatur ger HTTP 401: ${vag}`, async () => {
    for (const metod of ["POST", "GET"]) {
      const r = anrop(vag, { metod, rubriker: { "Next-Action": "40a08324ba451f8d49678af0d3cedc69c6c3771942" } })
      assert.equal(r.status, 401, `${metod} ${vag}`)
      assert.deepEqual(await r.json(), { error: "Inte inloggad" })
    }
    // Tom rubrik räknas också: Next tittar bara på om den finns.
    assert.equal(anrop(vag, { metod: "POST", rubriker: { "Next-Action": "" } }).status, 401, vag)
    // Förfalskad signatur, eller signerad för en annan väg, räcker inte.
    assert.equal(anrop(vag, { metod: "POST", rubriker: { "Next-Action": "x", ...konto("POST", "/admin") } }).status, 401, vag)
  })
}

test("server action på /idag med giltig signatur släpps vidare med rubrikerna", () => {
  const r = anrop("/idag", { metod: "POST", rubriker: { "Next-Action": "x", ...konto("POST", "/idag", { p: AGARE }) } })
  assert.ok(vidare(r))
  assert.ok(till_appen(r, "x-foodtruck-intern"))
})

test("en vanlig POST på /idag utan Next-Action släpps som förut", () => {
  assert.ok(vidare(anrop("/idag", { metod: "POST" })))
})
