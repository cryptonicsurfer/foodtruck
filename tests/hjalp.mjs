// Gemensamt för proven: signera rubriker som konto:s /verify gör (klient/konto-klient.ts), och en låtsad data-api.
// Bara påhittade värden: example.com/example.org, slumpade nycklar, UUID:n utan betydelse.
import crypto from "node:crypto"

export const NYCKEL = crypto.randomBytes(32).toString("hex")
export const DATA_NYCKEL = "da_foodtruck." + crypto.randomBytes(32).toString("base64url")
export const DATA_URL = "http://data-api.test:8080"

export function sattMiljo() {
  process.env.KONTO_APPNYCKEL = NYCKEL
  process.env.DATA_API_URL = DATA_URL
  process.env.DATA_API_APPNYCKEL = DATA_NYCKEL
  process.env.APP_URL = "https://foodtruck-staging.example.org"
}

const RUBRIKER = ["X-User-Id", "X-User-Email", "X-User-Name", "X-User-Role", "X-User-Org", "X-User-Typ", "X-Konto-Tid"]

export const CHEF = { id: "0b6f6c2e-6d1c-4c7a-9f0e-1d2c3b4a5f60", epost: "chef@example.com", namn: "Prov Chef", roll: "Head of Foodtruck", typ: "kommun" }
export const AGARE = { id: "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d", epost: "agare@example.org", namn: "Prov Ägare", roll: "Foodtrucker", typ: "extern" }

/** Rubrikerna konto skickar för metod och väg (rå, med %-kodningen kvar). */
export function konto(metod, vag, { p = CHEF, app = "foodtruck", tid = Math.floor(Date.now() / 1000), nyckel = NYCKEL } = {}) {
  const v = [p.id, encodeURIComponent(p.epost), encodeURIComponent(p.namn), encodeURIComponent(p.roll), "", p.typ, String(tid)]
  const m = ["v1", app, metod.toUpperCase(), vag.split("?")[0], ...v].join("\n")
  const sig = crypto.createHmac("sha256", Buffer.from(nyckel, "hex")).update(m, "utf8").digest("base64url")
  return { ...Object.fromEntries(RUBRIKER.map((n, i) => [n, v[i]])), "X-Konto-Sig": sig }
}

/** Som middleware skriver dem: x-foodtruck-metod, -vag och -intern (HMAC med nyckeln). */
export function interna(metod, vag, nyckel = NYCKEL) {
  const intern = crypto.createHmac("sha256", Buffer.from(nyckel, "hex"))
    .update(`foodtruck x-foodtruck-intern v1\n${metod.toUpperCase()}\n${vag}`, "utf8").digest("base64url")
  return { "x-foodtruck-metod": metod.toUpperCase(), "x-foodtruck-vag": vag, "x-foodtruck-intern": intern }
}

/** En låtsad data-api: varje anrop räknas, och svaret väljs av `svar(metod, väg)`. */
export function lataData(svar = () => ({ data: [] })) {
  const anrop = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const h = new Headers(init.headers)
    const post = { metod: init.method ?? "GET", vag: u.pathname, fraga: decodeURIComponent(u.search), url: String(url), auth: h.get("authorization"), anvandare: h.get("x-user-id"), body: init.body }
    anrop.push(post)
    const r = svar(post.metod, post.vag, post)
    if (r instanceof Response) return r
    if (r === null) return new Response(null, { status: 204 })
    return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } })
  }
  return { anrop, fetch }
}
