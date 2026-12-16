// lib/bokningsmejl.ts (C2-3, granskningen av PR 81 B6 och M6): texten, Stockholmstid, taket per användare och dygn och
// för appen, mottagarlistan på staging, och att ett fel blir en LARM-rad utan adress. En låtsad transport.
import { test } from "node:test"
import assert from "node:assert/strict"

const m = await import("../lib/bokningsmejl.ts")
const { skickaBokningsbekraftelse, nyRaknare, stockholm, tillaten, mottagarlista, bokningsmejl, TAK_PER_ANVANDARE, TAK_APPEN } = m

const SMTP = { SMTP_HOST: "smtp.example.com", SMTP_USER: "send@example.com", SMTP_PASSWORD: "x", SMTP_FROM: "Foodtruck <send@example.com>" }
const STAGING = { ...SMTP, APP_URL: "https://foodtruck-staging.businessfalkenberg.se" }
const PROD = { ...SMTP, APP_URL: "https://foodtruck.businessfalkenberg.se" }
const B = { id: 42, foodtruck: "Provvagnen", plats: { id: 7, name: "Torget <öst>", description: "Vid fontänen" }, start: "2030-06-01T16:00:00", end: "2030-06-01T22:00:00" }
const anv = (n = 1) => ({ id: `0000000${n}-0000-4000-8000-000000000000`, email: `agare${n}@example.org` })

function deps(env, extra = {}) {
  const skickat = [], larm = [], logg = []
  return {
    skickat, larm, logg,
    d: { env, raknare: nyRaknare(), skicka: async (_c, msg) => { skickat.push(msg) }, larm: (r) => larm.push(r), logg: (r) => logg.push(r), nu: () => new Date("2030-06-01T10:00:00Z"), ...extra },
  }
}

test("texten: ämnet, raderna och flowets meningar, med länken till platsen och allt escapat i html", () => {
  const { subject, text, html } = bokningsmejl(B, "https://foodtruck.businessfalkenberg.se/")
  assert.equal(subject, "Bokningsbekräftelse")
  for (const del of ["Provvagnen", "Torget <öst>", "https://foodtruck.businessfalkenberg.se/spaces/7", "16:00–22:00", "42", "Vid fontänen",
    "Tack för din bokning via Falkenberg Foodtruck App!", "Din plats är nu reserverad för ovan angivna tid.",
    "Vi ser fram emot att välkomna dig och din foodtruck till Falkenberg!", "Med vänliga hälsningar,\nBusiness Falkenberg",
    "Business Falkenberg, Falkenbergs kommun"]) {
    assert.ok(text.includes(del), del)
  }
  // t13: inga no-reply-fraser, och svar går till en riktig adress
  for (const del of [text, html]) {
    assert.ok(!/svara inte|automatiskt genererat|App Space/i.test(del))
  }
  assert.equal(bokningsmejl(B, "https://x").replyTo, "send@falkenbergsnaringsliv.se")
  assert.match(text, /lördag 1 juni 2030/)
  assert.ok(html.includes("Torget &lt;öst&gt;"))
  assert.ok(!html.includes("<öst>"))
  assert.ok(!/<img/i.test(html), "inga bilder")
})

test("Stockholmstid: en tid med zon räknas om, en naiv tid står som den är", () => {
  assert.deepEqual(stockholm("2030-06-01T14:00:00.000Z"), { datum: "2030-06-01", klocka: "16:00" })
  assert.deepEqual(stockholm("2030-01-15T23:30:00Z"), { datum: "2030-01-16", klocka: "00:30" })
  assert.deepEqual(stockholm("2030-06-01T16:00:00"), { datum: "2030-06-01", klocka: "16:00" })
})

test("skickas till den inloggades adress", async () => {
  const { d, skickat, larm } = deps(STAGING)
  assert.equal(await skickaBokningsbekraftelse(anv(), B, d), "skickat")
  assert.equal(skickat.length, 1)
  assert.equal(skickat[0].to, "agare1@example.org")
  assert.equal(larm.length, 0)
})

test("taket per användare och dygn: 20, sedan inget utskick och LARM", async () => {
  const { d, skickat, larm } = deps(STAGING)
  for (let i = 0; i < TAK_PER_ANVANDARE; i++) assert.equal(await skickaBokningsbekraftelse(anv(), B, d), "skickat")
  assert.equal(await skickaBokningsbekraftelse(anv(), B, d), "tak-anvandare")
  assert.equal(skickat.length, 20)
  assert.equal(larm.length, 1)
  assert.match(larm[0], /^LARM: /)
  // En annan användare får fortfarande mejl
  assert.equal(await skickaBokningsbekraftelse(anv(2), B, d), "skickat")
})

test("taket för appen: 200 per dygn, och nästa dygn börjar om", async () => {
  let nu = new Date("2030-06-01T10:00:00Z")
  const { d, skickat, larm } = deps(STAGING, { nu: () => nu })
  let n = 0
  for (let i = 0; i < TAK_APPEN; i++) assert.equal(await skickaBokningsbekraftelse(anv(Math.floor(i / 10) + 1), B, d), "skickat", `${++n}`)
  assert.equal(await skickaBokningsbekraftelse(anv(99), B, d), "tak-appen")
  assert.equal(skickat.length, 200)
  assert.equal(larm.length, 1)
  nu = new Date("2030-06-01T22:30:00Z") // 00:30 i Stockholm: nytt dygn
  assert.equal(await skickaBokningsbekraftelse(anv(99), B, d), "skickat")
})

test("mottagarlistan på staging: adresser och @domän, och den som inte står där får inget (utan adress i loggen)", async () => {
  const env = { ...STAGING, FOODTRUCK_MEJL_TILLATNA: " test1@example.org , @example.net " }
  const lista = mottagarlista(env)
  assert.deepEqual(lista, ["test1@example.org", "@example.net"])
  assert.ok(tillaten("Test1@Example.org", lista))
  assert.ok(tillaten("vem@example.net", lista))
  assert.ok(!tillaten("vem@sub.example.net", lista))
  assert.ok(!tillaten("vem@example.net.example.com", lista))
  assert.ok(!tillaten("agare1@example.org", lista))
  const { d, skickat, larm, logg } = deps(env)
  assert.equal(await skickaBokningsbekraftelse(anv(), B, d), "utanfor-listan")
  assert.equal(skickat.length, 0)
  assert.equal(larm.length, 0)
  assert.equal(logg.length, 1)
  assert.doesNotMatch(logg[0], /@/)
})

test("listan läses inte i prod (där vägrar appen starta med den satt)", () => {
  assert.equal(mottagarlista({ ...PROD, FOODTRUCK_MEJL_TILLATNA: "test1@example.org" }), null)
  assert.equal(mottagarlista({ ...STAGING, FOODTRUCK_MEJL_TILLATNA: "" }), null)
})

test("ett fel i utskicket kastar inte, och blir en LARM-rad utan adress", async () => {
  const { d, larm } = deps(STAGING, { skicka: async () => { throw new Error("SMTP: RCPT TO gav 550") } })
  assert.equal(await skickaBokningsbekraftelse(anv(), B, d), "fel")
  assert.equal(larm.length, 1)
  assert.match(larm[0], /^LARM: foodtruck bokningsmejl: .*RCPT TO gav 550/)
  assert.doesNotMatch(larm[0], /@/)
})

test("utan SMTP: LARM och inget utskick", async () => {
  const { d, skickat, larm } = deps({ APP_URL: STAGING.APP_URL })
  assert.equal(await skickaBokningsbekraftelse(anv(), B, d), "ingen-smtp")
  assert.equal(skickat.length, 0)
  assert.equal(larm.length, 1)
})

test("avsändarnamnet sätts i koden, bara adressen tas ur SMTP_FROM (fynd a i klickproven)", async () => {
  const { smtpConfigFromEnv, buildMessage, AVSANDARNAMN } = await import("../lib/mejl/smtp.ts")
  assert.equal(AVSANDARNAMN, "Business Falkenberg Foodtruck")
  for (const from of ["Kunskapsarbetaren <send@example.com>", "send@example.com", " send@example.com "]) {
    const cfg = smtpConfigFromEnv({ ...SMTP, SMTP_FROM: from })
    assert.equal(cfg.from, "Business Falkenberg Foodtruck <send@example.com>", from)
    const msg = buildMessage(cfg.from, { to: "a@example.org", subject: "x", text: "y" })
    assert.match(msg, /^From: Business Falkenberg Foodtruck <send@example\.com>\r\n/m)
    assert.doesNotMatch(msg, /Kunskapsarbetaren/)
  }
  for (const trasig of ["Namn <>", "ingen adress", "a@b@c"]) assert.equal(smtpConfigFromEnv({ ...SMTP, SMTP_FROM: trasig }), null, trasig)
})

test("Reply-To (t13): står i huvudet när den är satt, saknas annars, och en radbrytning stoppas", async () => {
  const { buildMessage } = await import("../lib/mejl/smtp.ts")
  const med = buildMessage("A <a@example.com>", { to: "b@example.org", subject: "x", text: "y", replyTo: "svar@example.com" })
  assert.match(med, /^Reply-To: svar@example\.com\r\n/m)
  assert.doesNotMatch(buildMessage("A <a@example.com>", { to: "b@example.org", subject: "x", text: "y" }), /^Reply-To:/m)
  assert.throws(() => buildMessage("A <a@example.com>", { to: "b@example.org", subject: "x", text: "y", replyTo: "a@x\r\nBcc: c@y" }))
})

test("bekräftelsen som skickas har Reply-To till avsändaradressen (t13)", async () => {
  const { d, skickat } = deps({ ...SMTP, APP_URL: "https://foodtruck.businessfalkenberg.se" })
  assert.equal(await skickaBokningsbekraftelse({ id: "u1", email: "ft@example.org" }, B, d), "skickat")
  assert.equal(skickat.length, 1)
  assert.equal(skickat[0].replyTo, "send@falkenbergsnaringsliv.se")
})
