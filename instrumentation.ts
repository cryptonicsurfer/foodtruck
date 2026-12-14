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
}
