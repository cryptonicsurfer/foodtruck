// app/actions.ts (C2, konto specs/c2-foodtruck.md, "Prov"): varje exporterad åtgärd prövar konto:s signatur först, utan
// signatur 401 och inga anrop mot data-api, admin-åtgärderna 403 för en foodtruckare (F45), och F15, F16 och F46 mot
// en låtsad data-api. Bokningsmejlet: bokningen står kvar när utskicket misslyckas.
// Körs med --experimental-test-module-mocks: next/headers.js, next/cache.js och SMTP-klienten är låtsade.
import { test, mock } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { CHEF, AGARE, DATA_NYCKEL, konto, interna, lataData, sattMiljo } from "./hjalp.mjs"

sattMiljo()
process.env.SMTP_HOST = "smtp.example.com"
process.env.SMTP_USER = "send@example.com"
process.env.SMTP_PASSWORD = "inte-ett-losenord"
process.env.SMTP_FROM = "Foodtruck <send@example.com>"

let rubriker = new Headers()
mock.module("next/headers.js", { exports: { headers: async () => rubriker } })
mock.module("next/cache.js", { exports: { revalidatePath() {}, revalidateTag() {} } })
const skickat = []
let smtpFel = null
const smtpUrl = new URL("../lib/mejl/smtp.ts", import.meta.url).href
const riktig = await import(smtpUrl)
mock.module(smtpUrl, {
  exports: {
    ...riktig,
    sendMail: async (_cfg, msg) => {
      skickat.push(msg)
      if (smtpFel) throw smtpFel
    },
  },
})

const actions = await import("../app/actions.ts")
const kalla = readFileSync(new URL("../app/actions.ts", import.meta.url), "utf8")

/** Inloggad som `p` på väg och metod, med middlewares rubriker. */
function som(p, metod = "POST", vag = "/booking") {
  rubriker = new Headers({ ...konto(metod, vag, { p }), ...interna(metod, vag) })
}
function osignerad(vag = "/idag") {
  // Som en POST /idag med Next-Action: middleware släpper igenom (publik väg) och skriver sina rubriker, men konto
  // har inte signerat något (t21).
  rubriker = new Headers({ ...interna("POST", vag), "Next-Action": "x" })
}

let data = lataData()
globalThis.fetch = (...a) => data.fetch(...a)

const EXPORTERADE = [...kalla.matchAll(/^export async function (\w+)\(/gm)].map((m) => m[1])
const ADMIN = EXPORTERADE.filter((n) => n.startsWith("admin"))

test("filen exporterar bara async-funktioner, och listan stämmer med modulen", () => {
  assert.ok(EXPORTERADE.length >= 30, `${EXPORTERADE.length}`)
  assert.deepEqual(Object.keys(actions).filter((k) => typeof actions[k] === "function").sort(), [...EXPORTERADE].sort())
  assert.deepEqual(EXPORTERADE.filter((n) => /^(login|logout|refreshToken|requestPasswordReset|resetPassword|getCurrentUser)$/.test(n)), [])
})

test("statiskt: varje exporterad åtgärd börjar med inloggad() eller kravAdmin(), admin-åtgärderna med kravAdmin()", () => {
  for (const namn of EXPORTERADE) {
    const start = kalla.indexOf(`export async function ${namn}(`)
    const kropp = kalla.slice(kalla.indexOf("{\n", kalla.indexOf("): Promise<Svar>", start)) + 2)
    const forsta = kropp.split("\n").map((r) => r.trim()).filter((r) => r && !r.startsWith("//"))
    assert.equal(forsta[0], "try {", namn)
    const vantat = namn.startsWith("admin") ? "const anv = await kravAdmin()" : /^const anv = await (inloggad|kravAdmin)\(\)$/
    if (typeof vantat === "string") assert.equal(forsta[1], vantat, namn)
    else assert.match(forsta[1], vantat, namn)
  }
})

/** Argument som ser rimliga ut, så att en åtgärd skulle gå vidare om kontrollen saknades. */
const ARG = {
  createBooking: [{ foodtruck: "1", space: "2", start: "2030-06-01T10:00:00", end: "2030-06-01T15:00:00" }],
  updateFoodTruck: ["1", { name: "x" }],
  uploadFoodTruckImage: [(() => { const f = new FormData(); f.append("file", new Blob(["x"]), "x.png"); return f })()],
  adminCreateFoodTruckUser: [{ email: "ny@example.org", first_name: "N", last_name: "Y" }],
  adminCreateFoodTruck: [{ name: "x", user: AGARE.id }],
  adminCreateSpaceBlockedDate: [{ space: 1, date: "2030-01-01", time_slot: "all_day" }],
  adminCreateDocument: [{ title: "x", link_type: "url", url: "https://example.com" }],
  adminDeleteFoodTruck: ["1", true, AGARE.id],
}
const args = (n) => ARG[n] ?? ["1", { name: "x" }]

for (const namn of EXPORTERADE) {
  test(`utan signatur: ${namn} ger 401 och inga anrop mot data-api`, async () => {
    data = lataData(() => ({ data: [{ id: 1, foodtruck: { id: 1 } }] }))
    osignerad()
    const r = await actions[namn](...args(namn))
    assert.equal(r.success, false, namn)
    assert.equal(r.status, 401, namn)
    assert.equal(data.anrop.length, 0, namn)
  })
}

for (const namn of ADMIN) {
  test(`foodtruckare: ${namn} ger 403 och inga anrop mot data-api (F45)`, async () => {
    data = lataData(() => ({ data: [{ id: 1 }] }))
    som(AGARE)
    const r = await actions[namn](...args(namn))
    assert.equal(r.status, 403, namn)
    assert.equal(data.anrop.length, 0, namn)
  })
}

test("en signatur för en annan väg än middlewares ger 401", async () => {
  data = lataData()
  rubriker = new Headers({ ...konto("POST", "/admin", { p: CHEF }), ...interna("POST", "/idag") })
  const r = await actions.adminGetAllFoodTrucks()
  assert.equal(r.status, 401)
  assert.equal(data.anrop.length, 0)
})

test("getCurrentUserWithRole kommer ur rubrikerna, utan anrop mot data-api", async () => {
  data = lataData()
  som(CHEF, "POST", "/admin")
  const r = await actions.getCurrentUserWithRole()
  assert.deepEqual(r.data, { id: CHEF.id, email: CHEF.epost, first_name: CHEF.namn, last_name: "", role: { name: "Head of Foodtruck" }, isAdmin: true })
  assert.equal(data.anrop.length, 0)
})

test("anropen mot data-api bär appnyckeln och id:t ur rubrikerna, aldrig något annat", async () => {
  data = lataData(() => ({ data: [] }))
  som(CHEF, "POST", "/admin")
  await actions.adminGetAllFoodTrucks()
  assert.equal(data.anrop.length, 1)
  assert.equal(data.anrop[0].auth, `Bearer ${DATA_NYCKEL}`)
  assert.equal(data.anrop[0].anvandare, CHEF.id)
})

// ---- F16, F46, F15 med en låtsad data-api -------------------------------------------------------------------------

const EGEN = { id: 11, name: "Egen vagn", user: AGARE.id }
const REGLER = { maximum_future_bookings: 5, maximum_days_ahead: 365, last_minute_booking_hours: 24 }
function bokningsData({ overlapp = [], spärr = [] } = {}) {
  return lataData((metod, vag, a) => {
    if (metod === "GET" && vag === "/items/foodtruck_rules") return { data: REGLER }
    if (metod === "GET" && vag === "/items/foodtrucks" && a.fraga.includes("$CURRENT_USER")) return { data: [EGEN] }
    if (metod === "GET" && vag === "/items/foodtruck_bookings" && a.fraga.includes("filter[foodtruck]")) return { data: [] }
    if (metod === "GET" && vag === "/items/spaces/2") return { data: { id: 2, name: "Torget", description: "Vid torget" } }
    if (metod === "GET" && vag === "/items/space_blocked_dates") return { data: spärr }
    if (metod === "GET" && vag === "/items/foodtruck_bookings" && a.fraga.includes("filter[space]")) return { data: overlapp }
    if (metod === "POST" && vag === "/items/foodtruck_bookings") return { data: { id: 99, ...JSON.parse(a.body) } }
    return new Response(JSON.stringify({ errors: [{ message: "oväntat" }] }), { status: 500, headers: { "content-type": "application/json" } })
  })
}
const imorgon = () => {
  const d = new Date(Date.now() + 3 * 864e5)
  return d.toISOString().slice(0, 10)
}

test("F16: en bokning för en annans vagn ger 403 och inget skrivs", async () => {
  data = bokningsData()
  som(AGARE)
  const r = await actions.createBooking({ foodtruck: "12", space: "2", start: `${imorgon()}T10:00:00`, end: `${imorgon()}T15:00:00` })
  assert.equal(r.status, 403)
  assert.equal(data.anrop.filter((a) => a.metod !== "GET").length, 0)
})

test("F16: Head of Foodtruck (ingen egen vagn) kan inte boka", async () => {
  data = lataData((metod, vag) => (vag === "/items/foodtruck_rules" ? { data: REGLER } : { data: [] }))
  som(CHEF)
  const r = await actions.createBooking({ foodtruck: "11", space: "2", start: `${imorgon()}T10:00:00`, end: `${imorgon()}T15:00:00` })
  assert.equal(r.success, false)
  assert.equal(data.anrop.filter((a) => a.metod !== "GET").length, 0)
})

test("bokningen för den egna vagnen går igenom med bara de fyra fälten, och bekräftelsen skickas", async () => {
  data = bokningsData()
  som(AGARE)
  skickat.length = 0
  smtpFel = null
  const r = await actions.createBooking({ foodtruck: "11", space: "2", start: `${imorgon()}T10:00:00`, end: `${imorgon()}T15:00:00`, user: CHEF.id, extra: 1 })
  assert.equal(r.success, true, r.error)
  const post = data.anrop.find((a) => a.metod === "POST")
  assert.deepEqual(Object.keys(JSON.parse(post.body)).sort(), ["end", "foodtruck", "space", "start"])
  assert.equal(JSON.parse(post.body).foodtruck, "11")
  await new Promise((r) => setImmediate(r))
  assert.equal(skickat.length, 1)
  assert.equal(skickat[0].to, AGARE.epost)
  assert.equal(skickat[0].subject, "Bokningsbekräftelse")
  assert.match(skickat[0].text, /Torget/)
  assert.match(skickat[0].text, /10:00–15:00/)
})

test("bokningen står kvar när utskicket misslyckas, och felet blir en LARM-rad utan adress", async () => {
  data = bokningsData()
  som(AGARE)
  smtpFel = new Error("SMTP: AUTH gav 535")
  const rader = []
  const fel = mock.method(console, "error", (...a) => rader.push(a.join(" ")))
  try {
    const r = await actions.createBooking({ foodtruck: "11", space: "2", start: `${imorgon()}T16:00:00`, end: `${imorgon()}T22:00:00` })
    assert.equal(r.success, true)
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
  } finally {
    fel.mock.restore()
    smtpFel = null
  }
  const larm = rader.filter((r) => r.startsWith("LARM:"))
  assert.equal(larm.length, 1, rader.join("\n"))
  assert.doesNotMatch(larm[0], /@/)
})

test("F16: den egna vagnen kan inte få ändrat user eller active, och en annans vagn inte alls", async () => {
  data = lataData((metod, vag, a) => (metod === "GET" && a.fraga.includes("$CURRENT_USER") ? { data: [EGEN] } : { data: {} }))
  som(AGARE, "POST", "/dashboard")
  for (const falt of [{ active: false }, { user: CHEF.id }, { name: "x", active: true }]) {
    const r = await actions.updateFoodTruck("11", falt)
    assert.equal(r.status, 400, JSON.stringify(falt))
  }
  assert.equal((await actions.updateFoodTruck("12", { name: "x" })).status, 403)
  assert.equal(data.anrop.filter((a) => a.metod !== "GET").length, 0)
  const ok = await actions.updateFoodTruck("11", { name: "Nytt namn", description: "d", image: "0f0f0f0f-0000-4000-8000-000000000000" })
  assert.equal(ok.success, true)
  const patch = data.anrop.filter((a) => a.metod === "PATCH")
  assert.equal(patch.length, 1)
  assert.equal(patch[0].vag, "/items/foodtrucks/11")
})

function avbokningsData(bokningensVagn) {
  return lataData((metod, vag, a) => {
    if (metod === "GET" && vag === "/items/foodtrucks") return { data: [EGEN] }
    if (metod === "GET" && vag === "/items/foodtruck_bookings/5") {
      return { data: { id: 5, foodtruck: { id: bokningensVagn, name: "V" }, space: { id: 2, name: "Torget" }, start: "2030-06-01T10:00:00", end: "2030-06-01T15:00:00", date_created: "2030-05-01T08:00:00" } }
    }
    if (metod === "DELETE") return null
    if (metod === "POST" && vag === "/items/foodtruck_cancelled_bookings") return { data: { id: 1 } }
    return new Response("{}", { status: 500, headers: { "content-type": "application/json" } })
  })
}

test("F46: en annans bokning kan inte avbokas (403, ingen DELETE)", async () => {
  data = avbokningsData(12)
  som(AGARE)
  const r = await actions.cancelBooking("5")
  assert.equal(r.status, 403)
  assert.equal(data.anrop.filter((a) => a.metod !== "GET").length, 0)
})

test("avbokningen av den egna bokningen tar bort den och loggar den som användaren (source = app)", async () => {
  data = avbokningsData(11)
  som(AGARE)
  const r = await actions.cancelBooking("5")
  assert.equal(r.success, true)
  const del = data.anrop.find((a) => a.metod === "DELETE")
  assert.equal(del.vag, "/items/foodtruck_bookings/5")
  const logg = data.anrop.find((a) => a.metod === "POST")
  assert.equal(logg.vag, "/items/foodtruck_cancelled_bookings")
  assert.equal(logg.anvandare, AGARE.id)
  assert.equal(logg.auth, `Bearer ${DATA_NYCKEL}`)
  assert.equal(JSON.parse(logg.body).source, "app")
})

test("F15: en plats med bokningar tas inte bort (409, ingen DELETE)", async () => {
  data = lataData((metod, vag) => (metod === "GET" && vag === "/items/foodtruck_bookings" ? { data: [{ id: 1 }] } : null))
  som(CHEF, "POST", "/admin")
  const r = await actions.adminDeleteSpace("2")
  assert.equal(r.status, 409)
  assert.equal(data.anrop.filter((a) => a.metod === "DELETE").length, 0)
  // Frågan är överlappsformen, över alla tider
  assert.match(data.anrop[0].fraga, /filter\[space\]\[_eq\]=2&filter\[start\]\[_lt\]=2100-01-01T00:00:00&filter\[end\]\[_gt\]=2000-01-01T00:00:00&fields=id,foodtruck.name,start,end/)
})

test("F15: en plats utan bokningar tas bort", async () => {
  data = lataData((metod) => (metod === "GET" ? { data: [] } : null))
  som(CHEF, "POST", "/admin")
  const r = await actions.adminDeleteSpace("2")
  assert.equal(r.success, true)
  assert.deepEqual(data.anrop.filter((a) => a.metod === "DELETE").map((a) => a.vag), ["/items/spaces/2"])
})

test("en foodtruckare skapas utan lösenord, med Foodtrucker-rollens id", async () => {
  data = lataData(() => ({ data: { id: AGARE.id } }))
  som(CHEF, "POST", "/admin")
  const r = await actions.adminCreateFoodTruckUser({ email: "Ny@Example.org", first_name: "N", last_name: "Y", password: "hemligt" })
  assert.equal(r.success, true)
  assert.equal(data.anrop.length, 1)
  assert.equal(data.anrop[0].vag, "/users")
  assert.deepEqual(JSON.parse(data.anrop[0].body), { email: "ny@example.org", first_name: "N", last_name: "Y", role: "678efff4-6582-41a5-8b5d-e197dac5ae73" })
})
