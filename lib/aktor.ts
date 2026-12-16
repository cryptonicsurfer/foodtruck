// "Lägg till aktör" i /admin: en ny foodtruckare (valfritt) och vagnen. Flödet ligger här och inte i sidan så att det går
// att prova. Ett fel ska stå i dialogen, inte i sidans felruta bakom den (klickproven av C2: en kommunadress gav 400
// "Kommunens adresser läggs inte upp här" från data-api, och dialogen stod bara kvar utan att säga något).

export type Svar = { success: boolean; data?: any; error?: string }

export type NyAktor = {
  name: string
  description?: string
  userId?: string
  userEmail?: string
  userFirstName?: string
  userLastName?: string
}

export type AktorApi = {
  skapaAnvandare: (d: { email: string; first_name: string; last_name: string }) => Promise<Svar>
  skapaVagn: (d: { name: string; description?: string; user: string }) => Promise<Svar>
}

/** ok, eller felet som ska visas i dialogen. Felmeddelandet från data-api (en 400 från /users) visas som det är. */
export async function skapaAktor(ny: NyAktor, nyAnvandare: boolean, api: AktorApi): Promise<{ ok: true } | { ok: false; fel: string }> {
  try {
    let userId = ny.userId
    if (nyAnvandare) {
      if (!ny.userEmail || !ny.userFirstName || !ny.userLastName) return { ok: false, fel: "Fyll i alla användarfält" }
      const u = await api.skapaAnvandare({ email: ny.userEmail, first_name: ny.userFirstName, last_name: ny.userLastName })
      if (!u.success || !u.data?.id) return { ok: false, fel: u.error || "Kunde inte skapa användare" }
      userId = String(u.data.id)
    }
    if (!userId) return { ok: false, fel: "Välj en användare eller skapa en ny" }
    const v = await api.skapaVagn({ name: ny.name, description: ny.description || undefined, user: userId })
    if (!v.success) return { ok: false, fel: v.error || "Kunde inte skapa foodtruck" }
    return { ok: true }
  } catch {
    return { ok: false, fel: "Ett fel uppstod" }
  }
}
