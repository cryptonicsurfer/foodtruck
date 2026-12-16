// Prövar nycklarna och mottagarlistan när servern startar (C2, konto specs/c2-foodtruck.md). Utan giltiga nycklar, eller
// med FOODTRUCK_MEJL_TILLATNA satt i prod, startar appen inte. Felet syns i docker logs direkt.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (process.env.NEXT_PHASE === "phase-production-build") return // next build har inga nycklar
  const { startfel } = await import("./lib/startkontroll.ts")
  const fel = startfel(process.env)
  if (fel.length) {
    for (const f of fel) console.error(`[foodtruck] ${f}.`)
    console.error("[foodtruck] Appen startar inte.")
    process.exit(1)
  }
  // Når appen data-api? (granskningen av foodtruck #24, B1: utan nätet foodtruck-data startar appen men varje anrop
  // misslyckas). Bara en rad i loggen, starten stoppas inte: data-api kan starta efter appen. Väntas inte in.
  const url = `${process.env.DATA_API_URL!.replace(/\/+$/, "")}/server/ping`
  void fetch(url, { signal: AbortSignal.timeout(5000), cache: "no-store" })
    .then((r) => {
      if (r.ok) console.log("[foodtruck] data-api svarar på /server/ping.")
      else console.error(`LARM: foodtruck: data-api /server/ping gav ${r.status} vid start.`)
    })
    .catch((e) => console.error(`LARM: foodtruck: data-api nås inte vid start (/server/ping): ${e?.cause?.code ?? e?.cause?.errors?.[0]?.code ?? e?.name ?? "fel"}. Är nätet foodtruck-data kopplat?`))
}
