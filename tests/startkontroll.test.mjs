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
  FOODTRUCK_MEJL_TILLATNA: "test@example.org",
}

test("giltiga nycklar och en mottagarlista på staging: inga fel", () => {
  assert.deepEqual(startfel(OK), [])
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
  const prod = { ...OK, APP_URL: "https://foodtruck.businessfalkenberg.se", FOODTRUCK_MEJL_TILLATNA: undefined }
  assert.ok(arProd(prod))
  assert.ok(arProd({ APP_URL: "https://foodtruck.businessfalkenberg.se/" }))
  assert.deepEqual(startfel(prod), [])
  const fel = startfel({ ...prod, FOODTRUCK_MEJL_TILLATNA: "test@example.org" })
  assert.equal(fel.length, 1)
  assert.match(fel[0], /^FOODTRUCK_MEJL_TILLATNA/)
  assert.deepEqual(startfel({ ...prod, FOODTRUCK_MEJL_TILLATNA: "  " }), [])
})

test("utanför prod stoppar en saknad eller tom FOODTRUCK_MEJL_TILLATNA starten (granskningen av #24, B2)", () => {
  for (const lista of [undefined, "", "   "]) {
    for (const app of ["https://foodtruck-staging.businessfalkenberg.se", "http://localhost:3000", undefined, "inte en adress"]) {
      const fel = startfel({ ...OK, APP_URL: app, FOODTRUCK_MEJL_TILLATNA: lista })
      assert.equal(fel.length, 1, `${app} ${JSON.stringify(lista)}`)
      assert.match(fel[0], /^FOODTRUCK_MEJL_TILLATNA saknas/)
    }
  }
})

test("arProd jämför värdnamnet ur APP_URL: schema, versaler, port och snedstreck spelar ingen roll (Skriv upp 3)", () => {
  for (const u of [
    "https://foodtruck.businessfalkenberg.se",
    "https://foodtruck.businessfalkenberg.se/",
    "https://foodtruck.businessfalkenberg.se//",
    "http://foodtruck.businessfalkenberg.se",
    "HTTPS://FOODTRUCK.BusinessFalkenberg.SE/",
    "https://foodtruck.businessfalkenberg.se:443/idag",
    "https://foodtruck.businessfalkenberg.se.",
    "  https://foodtruck.businessfalkenberg.se  ",
  ]) {
    assert.ok(arProd({ APP_URL: u }), u)
    assert.match(startfel({ ...OK, APP_URL: u })[0] ?? "", /^FOODTRUCK_MEJL_TILLATNA är satt i prod/, u)
  }
  for (const u of [
    "https://foodtruck-staging.businessfalkenberg.se",
    "https://foodtruck.businessfalkenberg.se.example.org",
    "https://x.foodtruck.businessfalkenberg.se",
    "http://localhost:3000",
    "",
    undefined,
  ]) {
    assert.ok(!arProd({ APP_URL: u }), String(u))
  }
})
