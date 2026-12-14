// lib/startkontroll.ts (instrumentation.ts): appen startar inte utan giltiga nycklar, och inte med mottagarlistan satt i
// prod (granskningen av PR 81, M6). Felen nämner bara variablernas namn, aldrig värdena.
import { test } from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"

const { startfel, arProd } = await import("../lib/startkontroll.ts")
const OK = {
  KONTO_APPNYCKEL: crypto.randomBytes(32).toString("hex"),
  DATA_API_APPNYCKEL: "da_foodtruck." + crypto.randomBytes(32).toString("base64url"),
  DATA_API_URL: "http://data-api-staging-konto:8080",
  APP_URL: "https://foodtruck-staging.businessfalkenberg.se",
}

test("giltiga nycklar: inga fel", () => {
  assert.deepEqual(startfel(OK), [])
  assert.deepEqual(startfel({ ...OK, FOODTRUCK_MEJL_TILLATNA: "test@example.org" }), [])
})

test("KONTO_APPNYCKEL: saknas, för kort, versaler", () => {
  for (const k of [undefined, "", "ab", OK.KONTO_APPNYCKEL.toUpperCase(), OK.KONTO_APPNYCKEL + "0"]) {
    const fel = startfel({ ...OK, KONTO_APPNYCKEL: k })
    assert.equal(fel.length, 1, String(k))
    assert.match(fel[0], /^KONTO_APPNYCKEL/)
  }
})

test("DATA_API_APPNYCKEL: fel app, fel längd, saknas", () => {
  for (const k of [undefined, "", "da_crm." + "a".repeat(43), "da_foodtruck." + "a".repeat(42), "da_foodtruck." + "a".repeat(43) + "!"]) {
    const fel = startfel({ ...OK, DATA_API_APPNYCKEL: k })
    assert.equal(fel.length, 1, String(k))
    assert.match(fel[0], /^DATA_API_APPNYCKEL/)
    if (k) assert.ok(!fel[0].includes(k), "värdet skrivs inte ut")
  }
})

test("DATA_API_URL saknas eller är ingen http(s)-adress", () => {
  for (const u of [undefined, "", "data-api:8080", "ftp://x"]) assert.match(startfel({ ...OK, DATA_API_URL: u })[0], /^DATA_API_URL/, String(u))
})

test("FOODTRUCK_MEJL_TILLATNA i prod stoppar starten", () => {
  const prod = { ...OK, APP_URL: "https://foodtruck.businessfalkenberg.se" }
  assert.ok(arProd(prod))
  assert.ok(arProd({ APP_URL: "https://foodtruck.businessfalkenberg.se/" }))
  assert.deepEqual(startfel(prod), [])
  const fel = startfel({ ...prod, FOODTRUCK_MEJL_TILLATNA: "test@example.org" })
  assert.equal(fel.length, 1)
  assert.match(fel[0], /^FOODTRUCK_MEJL_TILLATNA/)
  assert.deepEqual(startfel({ ...prod, FOODTRUCK_MEJL_TILLATNA: "  " }), [])
})
