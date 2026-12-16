import { test } from "node:test"
import assert from "node:assert/strict"
import { skapaAktor, type AktorApi } from "./aktor.ts"

const NY = { name: "Nya vagnen", userEmail: "x@falkenberg.se", userFirstName: "A", userLastName: "B" }

function api(anvandare: any, vagn: any = { success: true, data: { id: 9 } }) {
  const anrop: string[] = []
  const a: AktorApi = {
    skapaAnvandare: async () => { anrop.push("anvandare"); return anvandare },
    skapaVagn: async (d) => { anrop.push(`vagn ${d.user}`); return vagn },
  }
  return { a, anrop }
}

test("en 400 från /users visas i dialogen som data-api skrev den, och ingen vagn skapas", async () => {
  const { a, anrop } = api({ success: false, error: "Kommunens adresser läggs inte upp här", status: 400 })
  assert.deepEqual(await skapaAktor(NY, true, a), { ok: false, fel: "Kommunens adresser läggs inte upp här" })
  assert.deepEqual(anrop, ["anvandare"])
})

test("andra fel från /users och från vagnen har ett meddelande, aldrig tomt", async () => {
  assert.deepEqual(await skapaAktor(NY, true, api({ success: false }).a), { ok: false, fel: "Kunde inte skapa användare" })
  assert.deepEqual(await skapaAktor(NY, true, api({ success: true, data: {} }).a), { ok: false, fel: "Kunde inte skapa användare" })
  const v = api({ success: true, data: { id: "u1" } }, { success: false, error: "Namnet finns redan" })
  assert.deepEqual(await skapaAktor(NY, true, v.a), { ok: false, fel: "Namnet finns redan" })
  assert.deepEqual(v.anrop, ["anvandare", "vagn u1"])
  const kast: AktorApi = { skapaAnvandare: async () => { throw new Error("nät") }, skapaVagn: async () => ({ success: true }) }
  assert.deepEqual(await skapaAktor(NY, true, kast), { ok: false, fel: "Ett fel uppstod" })
})

test("saknade fält och ingen vald användare stoppas före anropen", async () => {
  const { a, anrop } = api({ success: true, data: { id: "u1" } })
  assert.deepEqual(await skapaAktor({ ...NY, userLastName: "" }, true, a), { ok: false, fel: "Fyll i alla användarfält" })
  assert.deepEqual(await skapaAktor({ name: "V" }, false, a), { ok: false, fel: "Välj en användare eller skapa en ny" })
  assert.deepEqual(anrop, [])
})

test("lyckat: befintlig användare och ny användare", async () => {
  const b = api(null)
  assert.deepEqual(await skapaAktor({ name: "V", userId: "u7" }, false, b.a), { ok: true })
  assert.deepEqual(b.anrop, ["vagn u7"])
  const n = api({ success: true, data: { id: "u8" } })
  assert.deepEqual(await skapaAktor(NY, true, n.a), { ok: true })
  assert.deepEqual(n.anrop, ["anvandare", "vagn u8"])
})
