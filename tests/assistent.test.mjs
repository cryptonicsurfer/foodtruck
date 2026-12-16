// Assistenten efter C2: guard() prövar konto:s signatur själv (401/403 utan anrop mot data-api), create_foodtrucker
// skapar kontot utan lösenord och utan återställningsmejl, delete_foodtrucker tar bort rollen (DELETE /users/<id>)
// och vagnen men raderar aldrig kontot, och förslagsloggen skrivs med Head of Foodtrucks eget id.
import { test, mock } from "node:test"
import assert from "node:assert/strict"
import { CHEF, AGARE, konto, interna, lataData, sattMiljo } from "./hjalp.mjs"

sattMiljo()
process.env.ASSISTANT_ENABLED = "1"
let rubriker = new Headers()
mock.module("next/headers.js", { exports: { headers: async () => rubriker } })

const { guard } = await import("../lib/assistant/guard.ts")
const { executeProposal } = await import("../lib/assistant/execute.ts")
const { logProposal, claimRow } = await import("../lib/assistant/log.ts")

let data = lataData()
globalThis.fetch = (...a) => data.fetch(...a)

const VAG = "/api/admin-assistant"
const req = () => new Request(`https://ft.example${VAG}`, { method: "POST", headers: { "sec-fetch-site": "same-origin" } })
const som = (p) => { rubriker = new Headers({ ...konto("POST", VAG, { p }), ...interna("POST", VAG) }) }
const ANV = { id: CHEF.id, email: CHEF.epost, name: CHEF.namn, roll: "Head of Foodtruck", typ: "kommun", admin: true }

test("guard: utan signatur 401, foodtruckare 403, chefen släpps in. Inga anrop mot data-api", async () => {
  data = lataData()
  rubriker = new Headers(interna("POST", VAG))
  assert.equal((await guard(req(), "chat")).status, 401)
  som(AGARE)
  assert.equal((await guard(req(), "chat")).status, 403)
  som(CHEF)
  const g = await guard(req(), "chat")
  assert.equal(g.anv.id, CHEF.id)
  assert.equal(data.anrop.length, 0)
})

test("guard: avstängd assistent ger 404 före allt annat", async () => {
  process.env.ASSISTANT_ENABLED = "0"
  try {
    som(CHEF)
    assert.equal((await guard(req(), "chat")).status, 404)
  } finally {
    process.env.ASSISTANT_ENABLED = "1"
  }
})

const SNAP = { today: "2030-01-01", spaces: [], bookings: [], blocks: [], foodtrucks: [{ id: 9, name: "Provvagnen", user: { id: AGARE.id, email: AGARE.epost } }], rules: null }

test("create_foodtrucker: POST /users utan lösenord, vagnen, och inget återställningsmejl", async () => {
  data = lataData((m, v) => ({ data: { id: v === "/users" ? AGARE.id : 9 } }))
  const r = await executeProposal({ kind: "create_foodtrucker", first_name: "N", last_name: "Y", email: "ny@example.org", foodtruck_name: "Nya vagnen" }, ANV, SNAP)
  assert.equal(r.ok, true)
  assert.deepEqual(data.anrop.map((a) => `${a.metod} ${a.vag}`), ["POST /users", "POST /items/foodtrucks"])
  const kropp = JSON.parse(data.anrop[0].body)
  assert.equal(kropp.password, undefined)
  assert.equal(kropp.role, "678efff4-6582-41a5-8b5d-e197dac5ae73")
  assert.ok(!data.anrop.some((a) => a.vag.startsWith("/auth")))
  assert.match(r.message, /loggar in med en kod/)
  // Värden kommer från APP_URL (fynd b i klickproven): staging pekar inte på prod.
  assert.match(r.message, /på foodtruck-staging\.example\.org\.$/)
  assert.doesNotMatch(r.message, /foodtruck\.businessfalkenberg\.se/)
  assert.ok(data.anrop.every((a) => a.anvandare === CHEF.id))
})

test("delete_foodtrucker: vagnen bort och rollen bort (DELETE /users/<id>), kontot raderas aldrig av appen", async () => {
  data = lataData((m) => (m === "DELETE" ? null : { data: { role: "678efff4-6582-41a5-8b5d-e197dac5ae73" } }))
  const r = await executeProposal({ kind: "delete_foodtrucker", foodtruck_id: 9, delete_user: true }, ANV, SNAP)
  assert.equal(r.ok, true)
  assert.deepEqual(data.anrop.map((a) => `${a.metod} ${a.vag}`), ["DELETE /items/foodtrucks/9", `GET /users/${AGARE.id}`, `DELETE /users/${AGARE.id}`])
  assert.match(r.message, /rollen Foodtrucker/)
})

test("förslagsloggen skrivs med chefens eget id, i raden och i X-User-Id", async () => {
  data = lataData(() => ({ data: { id: "f0000000-0000-4000-8000-000000000000" } }))
  await logProposal({ prompt: "p", proposal: { kind: "unblock", block_ids: [] }, card: {} }, ANV)
  assert.equal(JSON.parse(data.anrop[0].body).user, CHEF.id)
  assert.equal(data.anrop[0].anvandare, CHEF.id)
  assert.equal(data.anrop[0].vag, "/items/foodtruck_assistant_actions")
  data = lataData(() => ({ data: [{ id: "x" }] }))
  assert.equal(await claimRow("f0000000-0000-4000-8000-000000000000", "confirming", ANV), true)
  assert.equal(data.anrop[0].metod, "PATCH")
  assert.equal(data.anrop[0].anvandare, CHEF.id)
})

test("appVard: APP_URL:s värd, annars prod, också vid ett trasigt värde", async () => {
  const { appVard } = await import("../lib/assistant/execute.ts")
  assert.equal(appVard({ APP_URL: "https://foodtruck-staging.businessfalkenberg.se/" }), "foodtruck-staging.businessfalkenberg.se")
  assert.equal(appVard({}), "foodtruck.businessfalkenberg.se")
  assert.equal(appVard({ APP_URL: "inte en url" }), "foodtruck.businessfalkenberg.se")
})
