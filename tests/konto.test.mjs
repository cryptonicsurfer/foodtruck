// lib/konto-klient.ts (kopian ur konto) mot konto:s testvektorer, och lib/anvandare.ts: id:t kommer bara ur konto:s
// signerade rubriker, och utan giltig signatur blir det 401 (C2, konto specs/c2-foodtruck.md).
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { NYCKEL, CHEF, AGARE, konto, interna, sattMiljo } from "./hjalp.mjs"

sattMiljo()
const { identitet } = await import("../lib/konto-klient.ts")
const { ur_rubriker, fran_rubriker, metod_och_vag, Nekad, ADMIN_ROLL, FOODTRUCKER_ROLL } = await import("../lib/anvandare.ts")

const tv = JSON.parse(readFileSync(new URL("./konto-testvektorer.json", import.meta.url), "utf8"))

for (const v of tv.vektorer) {
  test(`konto-klient: ${v.namn}`, () => {
    const fn = () => identitet((n) => v.rubriker[n] ?? null, v.metod, v.vag, v.app, tv.nyckel, v.nu)
    if (v.vantat === "undantag") assert.throws(fn)
    else assert.deepEqual(fn(), v.vantat)
  })
}

const las = (h) => (n) => {
  for (const [k, val] of Object.entries(h)) if (k.toLowerCase() === n.toLowerCase()) return val
  return null
}

test("rollerna är exakt Head of Foodtruck och Foodtrucker", () => {
  assert.equal(ADMIN_ROLL, "Head of Foodtruck")
  assert.equal(FOODTRUCKER_ROLL, "Foodtrucker")
})

test("en giltig signatur ger id:t ur rubrikerna, och admin bara för Head of Foodtruck", () => {
  const chef = ur_rubriker(las(konto("GET", "/admin")), "GET", "/admin")
  assert.deepEqual(chef, { id: CHEF.id, email: CHEF.epost, name: CHEF.namn, roll: "Head of Foodtruck", typ: "kommun", admin: true })
  const agare = ur_rubriker(las(konto("GET", "/booking", { p: AGARE })), "GET", "/booking")
  assert.equal(agare.id, AGARE.id)
  assert.equal(agare.admin, false)
})

test("utan signatur, med fel signatur, annan app, annan väg, gammal tid: null", () => {
  assert.equal(ur_rubriker(() => null, "GET", "/"), null)
  const h = konto("GET", "/")
  assert.equal(ur_rubriker(las({ ...h, "X-Konto-Sig": h["X-Konto-Sig"].slice(0, -2) + "AA" }), "GET", "/"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/", { app: "crm" })), "GET", "/"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/admin")), "GET", "/booking"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/admin")), "POST", "/admin"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/", { tid: Math.floor(Date.now() / 1000) - 120 })), "GET", "/"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/", { nyckel: "1".repeat(64) })), "GET", "/"), null)
})

test("ett förfalskat X-User-Id eller X-User-Role bryter signaturen", () => {
  const h = konto("GET", "/", { p: AGARE })
  assert.equal(ur_rubriker(las({ ...h, "X-User-Id": CHEF.id }), "GET", "/"), null)
  assert.equal(ur_rubriker(las({ ...h, "X-User-Role": "Head%20of%20Foodtruck" }), "GET", "/"), null)
  assert.equal(ur_rubriker(las({ ...h, "X-User-Email": "annan@example.com" }), "GET", "/"), null)
})

test("en annan roll, eller ett tjänstekonto, släpps inte in", () => {
  assert.equal(ur_rubriker(las(konto("GET", "/", { p: { ...CHEF, roll: "CRM användare" } })), "GET", "/"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/", { p: { ...CHEF, roll: "admin" } })), "GET", "/"), null)
  assert.equal(ur_rubriker(las(konto("GET", "/", { p: { ...AGARE, typ: "tjanst" } })), "GET", "/"), null)
})

test("fran_rubriker: metod och väg bara ur middlewares rubriker med rätt x-foodtruck-intern", () => {
  const ok = { ...konto("POST", "/booking", { p: AGARE }), ...interna("POST", "/booking") }
  assert.equal(fran_rubriker(las(ok)).id, AGARE.id)
  // Utan middlewares rubriker: 401, också med en giltig signatur från konto.
  assert.throws(() => fran_rubriker(las(konto("POST", "/booking"))), (e) => e instanceof Nekad && e.status === 401)
  // Förfalskad väg: x-foodtruck-intern stämmer inte.
  const falsk = { ...konto("POST", "/idag"), ...interna("POST", "/booking"), "x-foodtruck-vag": "/idag" }
  assert.equal(metod_och_vag(las(falsk)), null)
  assert.throws(() => fran_rubriker(las(falsk)), (e) => e.status === 401)
  // Intern med en annan nyckel.
  assert.throws(() => fran_rubriker(las({ ...konto("POST", "/booking"), ...interna("POST", "/booking", "2".repeat(64)) })), (e) => e.status === 401)
})

test("fran_rubriker: middlewares rubriker utan konto:s signatur ger 401 (t21: POST /idag)", () => {
  assert.throws(() => fran_rubriker(las(interna("POST", "/idag"))), (e) => e instanceof Nekad && e.status === 401)
})

test("fel nyckel i miljön kastar", () => {
  const forra = process.env.KONTO_APPNYCKEL
  process.env.KONTO_APPNYCKEL = "kort"
  try {
    assert.throws(() => ur_rubriker(() => null, "GET", "/"))
  } finally {
    process.env.KONTO_APPNYCKEL = forra
  }
  assert.equal(process.env.KONTO_APPNYCKEL, NYCKEL)
})
