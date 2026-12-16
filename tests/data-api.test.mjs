// lib/data-api.ts: samma vägar och frågeformer som förut (de är provade i data-api:s parity), nu med appnyckeln och
// X-User-Id. Ingen ny form utan ett parity-prov i data-api först. /idag frågar anonymt: varken nyckel eller id.
// Formerna nedan är avskrivna ur den gamla lib/directus-server.ts (ace16d9), en mot en.
import { test } from "node:test"
import assert from "node:assert/strict"
import { CHEF, DATA_NYCKEL, DATA_URL, lataData, sattMiljo } from "./hjalp.mjs"

sattMiljo()
const { dataApi, anonymt, FOODTRUCKER_ROLL_ID, FOODTRUCK_FOLDER_ID } = await import("../lib/data-api.ts")
const ANV = { id: CHEF.id, email: CHEF.epost, name: CHEF.namn, roll: "Head of Foodtruck", typ: "kommun", admin: true }
const R = "678efff4-6582-41a5-8b5d-e197dac5ae73"
const U1 = "11111111-1111-4111-8111-111111111111"

let data
globalThis.fetch = (...a) => data.fetch(...a)

const FORMER = [
  ["getFoodTrucks", [], "GET", "/items/foodtrucks"],
  ["getFoodTruck", ["3"], "GET", "/items/foodtrucks/3"],
  ["getFoodTruckByUser", [], "GET", "/items/foodtrucks?filter[user][_eq]=$CURRENT_USER"],
  ["updateFoodTruck", ["3", { name: "x" }], "PATCH", "/items/foodtrucks/3"],
  ["updateSpace", ["4", { name: "x" }], "PATCH", "/items/spaces/4"],
  ["createSpace", [{ name: "x" }], "POST", "/items/spaces"],
  ["deleteSpace", ["4"], "DELETE", "/items/spaces/4"],
  ["getAllSpaces", [], "GET", "/items/spaces?fields=*&sort=name&limit=-1"],
  ["getSpaces", [], "GET", "/items/spaces?fields=*,time_slots.*"],
  ["getSpacesWithBookings", ["2030-01-01T00:00:00", "2030-01-31T23:59:59"], "GET",
    "/items/spaces?fields=*,bookings.*,bookings.foodtruck.*&filter[bookings][start][_between]=[2030-01-01T00%3A00%3A00,2030-01-31T23%3A59%3A59]"],
  ["getSpace", ["4"], "GET", "/items/spaces/4?fields=*,time_slots.*"],
  ["getBookings", [], "GET", "/items/foodtruck_bookings"],
  ["getBookingsForDateRange", ["2030-01-01T00:00:00", "2030-02-01"], "GET",
    "/items/foodtruck_bookings?filter[start][_between]=[2030-01-01T00%3A00%3A00,2030-02-01]&fields=*,space.*,foodtruck.*&sort=start&limit=-1"],
  ["getFoodTruckBookings", ["3"], "GET", "/items/foodtruck_bookings?filter[foodtruck][_eq]=3&sort=start&fields=*,space.*,foodtruck.*"],
  ["getBookingSnapshot", ["5"], "GET", "/items/foodtruck_bookings/5?fields=id,foodtruck.id,foodtruck.name,space.id,space.name,start,end,date_created"],
  ["getBookingRules", [], "GET", "/items/foodtruck_rules"],
  ["checkOverlappingBookings", ["4", "2030-01-01T10:00:00", "2030-01-01T15:00:00"], "GET",
    "/items/foodtruck_bookings?filter[space][_eq]=4&filter[start][_lt]=2030-01-01T15%3A00%3A00&filter[end][_gt]=2030-01-01T10%3A00%3A00&fields=id,foodtruck.name,start,end"],
  ["createBooking", [{ foodtruck: "3", space: "4", start: "a", end: "b" }], "POST", "/items/foodtruck_bookings"],
  ["deleteBooking", ["5"], "DELETE", "/items/foodtruck_bookings/5"],
  ["createCancelledBooking", [{ booking: 5 }], "POST", "/items/foodtruck_cancelled_bookings?fields=id"],
  ["getAllFoodTrucksWithUsers", [], "GET", "/items/foodtrucks?fields=*,user.id,user.email,user.first_name,user.last_name,bookings.id"],
  ["setFoodTruckActive", ["3", false], "PATCH", "/items/foodtrucks/3"],
  ["deleteFoodTruck", ["3"], "DELETE", "/items/foodtrucks/3"],
  ["getSpaceBlockedDates", [], "GET", "/items/space_blocked_dates?fields=*,space.id,space.name&filter[status][_neq]=archived&sort=date&limit=-1"],
  ["isSpaceBlocked", ["4", "2030-01-01", "morning"], "GET",
    "/items/space_blocked_dates?fields=*&filter[space][_eq]=4&filter[date][_eq]=2030-01-01&filter[status][_neq]=archived"],
  ["createSpaceBlockedDate", [{ space: 4, date: "2030-01-01", time_slot: "all_day" }], "POST", "/items/space_blocked_dates"],
  ["deleteSpaceBlockedDate", ["6"], "DELETE", "/items/space_blocked_dates/6"],
  ["updateBookingRules", [{ maximum_days_ahead: 3 }], "PATCH", "/items/foodtruck_rules"],
  ["createFoodTruckUser", [{ email: "ny@example.org", first_name: "N", last_name: "Y" }], "POST", "/users"],
  ["createFoodTruck", [{ name: "x", user: U1 }], "POST", "/items/foodtrucks"],
  ["getDocuments", [], "GET", "/items/documents?fields=*,file.*&filter[status][_eq]=published&sort=sort"],
  ["getDocumentsAdmin", [], "GET", "/items/documents?fields=*,file.*&filter[status][_neq]=archived&sort=sort"],
  ["createDocument", [{ title: "x", link_type: "url" }], "POST", "/items/documents"],
  ["updateDocument", ["7", { title: "x" }], "PATCH", "/items/documents/7"],
  ["deleteDocument", ["7"], "DELETE", "/items/documents/7"],
]

for (const [namn, arg, metod, form] of FORMER) {
  test(`samma form som förut: ${namn}`, async () => {
    data = lataData((m) => (m === "DELETE" ? null : { data: m === "GET" ? [] : { id: 1 } }))
    await dataApi[namn](...arg, ANV)
    assert.equal(data.anrop.length, 1)
    const a = data.anrop[0]
    assert.equal(a.metod, metod)
    assert.equal(a.url, `${DATA_URL}${form}`)
    assert.equal(a.auth, `Bearer ${DATA_NYCKEL}`)
    assert.equal(a.anvandare, CHEF.id)
  })
}

test("foodtruckare utan vagn: först vagnarnas användare, sedan /users med rollens id", async () => {
  data = lataData((m, v) => (v === "/items/foodtrucks" ? { data: [{ user: U1 }, { user: null }] } : { data: [] }))
  await dataApi.getUsersWithoutFoodTruck(ANV)
  assert.deepEqual(data.anrop.map((a) => a.url), [
    `${DATA_URL}/items/foodtrucks?fields=user`,
    `${DATA_URL}/users?fields=id,email,first_name,last_name&filter[role][_eq]=${R}&filter[id][_nin]=${U1}`,
  ])
})

test("borttagning av en foodtruckare: rollen kontrolleras, sedan DELETE /users/<id> (konto tar bort rollen)", async () => {
  data = lataData((m) => (m === "DELETE" ? null : { data: { role: R } }))
  await dataApi.deleteFoodTruckUser(U1, ANV)
  assert.deepEqual(data.anrop.map((a) => `${a.metod} ${a.url}`), [`GET ${DATA_URL}/users/${U1}?fields=role`, `DELETE ${DATA_URL}/users/${U1}`])
  data = lataData(() => ({ data: { role: "annan-roll" } }))
  await assert.rejects(dataApi.deleteFoodTruckUser(U1, ANV))
  assert.equal(data.anrop.length, 1)
})

test("Foodtrucker-rollens id och mappen är kontraktets", () => {
  assert.equal(FOODTRUCKER_ROLL_ID, R)
  assert.equal(FOODTRUCK_FOLDER_ID, "d4d54e82-a2b2-4a96-babc-d44c4e9e55ec")
})

test("uppladdningen: POST /files, mappen före filen, utan Content-Type från appen", async () => {
  data = lataData(() => ({ data: { id: U1 } }))
  const fd = new FormData()
  fd.append("file", new Blob(["x"], { type: "image/png" }), "x.png")
  fd.append("folder", "annan-mapp")
  await dataApi.uploadFile(fd, ANV)
  const a = data.anrop[0]
  assert.equal(a.url, `${DATA_URL}/files`)
  assert.deepEqual([...a.body.keys()], ["folder", "file"])
  assert.equal(a.body.get("folder"), FOODTRUCK_FOLDER_ID)
  assert.equal(a.anvandare, CHEF.id)
})

test("ett id i vägen kan inte ändra vägen", async () => {
  data = lataData(() => ({ data: {} }))
  await dataApi.getSpace("4?fields=user.*", ANV)
  assert.equal(data.anrop[0].url, `${DATA_URL}/items/spaces/4%3Ffields%3Duser.*?fields=*,time_slots.*`)
})

test("anonymt (/idag): varken Authorization eller X-User-Id", async () => {
  data = lataData(() => ({ data: [{ id: 1 }] }))
  const svar = await anonymt("/items/spaces?fields=id,name,address,location,time_slots&limit=-1")
  assert.deepEqual(svar, [{ id: 1 }])
  assert.equal(data.anrop[0].auth, null)
  assert.equal(data.anrop[0].anvandare, null)
})

test("ett fel från data-api behåller statusen", async () => {
  data = lataData(() => new Response(JSON.stringify({ errors: [{ message: "nej" }] }), { status: 403, headers: { "content-type": "application/json" } }))
  await assert.rejects(dataApi.getFoodTrucks(ANV), (e) => e.status === 403 && e.message === "nej")
})
