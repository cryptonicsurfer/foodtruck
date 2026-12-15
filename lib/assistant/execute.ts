/**
 * Run a confirmed proposal — always as the USER (X-User-Id from konto's headers), so data-api's rules apply exactly as
 * in /admin and its log records who did it. Re-checks the current state first; never trusts what was true when the
 * card was made.
 */
import { dataApi } from "../data-api.ts"
import type { Anvandare } from "../anvandare.ts"
import type { Proposal, Snapshot } from "./impact.ts"
import { PROD_URL } from "../startkontroll.ts"

/** Värden ägaren loggar in på: appens egen (APP_URL), så att staging inte pekar på prod (klickproven av C2, fynd b). */
export function appVard(env: Record<string, string | undefined> = process.env): string {
  try {
    return new URL(env.APP_URL || PROD_URL).host
  } catch {
    return new URL(PROD_URL).host
  }
}

export type ExecResult = { ok: boolean; message: string; details?: unknown }

const sid = (x: any) => Number(x?.id ?? x)

export async function executeProposal(p: Proposal, anv: Anvandare, data: Snapshot): Promise<ExecResult> {
  switch (p.kind) {
    case "block": {
      let created = 0, skipped = 0
      const failed: string[] = []
      for (const space of p.space_ids) {
        for (const date of p.dates) {
          const exists = data.blocks.some((b) => sid(b.space) === space && b.date === date && (b.time_slot === "all_day" || b.time_slot === p.time_slot))
          if (exists) { skipped++; continue }
          try {
            await dataApi.createSpaceBlockedDate({ space, date, time_slot: p.time_slot, ...(p.reason ? { reason: p.reason } : {}) }, anv)
            created++
          } catch (e) {
            failed.push(`${space}/${date}: ${(e as Error).message}`)
          }
        }
      }
      return {
        ok: failed.length === 0,
        message: `${created} ${created === 1 ? "spärr skapad" : "spärrar skapade"}${skipped ? `, ${skipped} fanns redan` : ""}${failed.length ? `, ${failed.length} misslyckades` : ""}.`,
        details: { created, skipped, failed },
      }
    }
    case "unblock": {
      let removed = 0
      const failed: string[] = []
      for (const id of p.block_ids) {
        if (!data.blocks.some((b) => Number(b.id) === id)) continue
        try {
          await dataApi.deleteSpaceBlockedDate(String(id), anv)
          removed++
        } catch (e) {
          failed.push(`${id}: ${(e as Error).message}`)
        }
      }
      return { ok: failed.length === 0, message: `${removed} ${removed === 1 ? "spärr borttagen" : "spärrar borttagna"}${failed.length ? `, ${failed.length} misslyckades` : ""}.`, details: { removed, failed } }
    }
    case "update_space": {
      await dataApi.updateSpace(String(p.space_id), p.changes, anv)
      return { ok: true, message: "Platsen är uppdaterad." }
    }
    case "create_space": {
      const res = await dataApi.createSpace({
        name: p.name,
        description: p.description ?? null,
        location: { type: "Point", coordinates: [p.lng, p.lat] },
        time_slots: p.time_slots,
        bookable_from: p.bookable_from ?? null,
        bookable_to: p.bookable_to ?? null,
        address: p.address ?? null,
        aliases: p.aliases?.length ? p.aliases : null,
      }, anv)
      return { ok: true, message: `Platsen ${p.name} är skapad.`, details: { id: res.data?.id } }
    }
    case "add_alias": {
      const space = data.spaces.find((s) => Number(s.id) === p.space_id)
      const aliases: string[] = space?.aliases ?? []
      if (aliases.some((a) => a.toLowerCase() === p.alias.toLowerCase())) return { ok: true, message: "Smeknamnet fanns redan." }
      await dataApi.updateSpace(String(p.space_id), { aliases: [...aliases, p.alias] }, anv)
      return { ok: true, message: `"${p.alias}" är sparat som smeknamn.` }
    }
    case "update_rules": {
      await dataApi.updateBookingRules(p.changes, anv)
      return { ok: true, message: "Bokningsreglerna är ändrade." }
    }
    case "create_foodtrucker": {
      // data-api → konto P3: an external account with the Foodtrucker role, no password and no mail. The foodtrucker
      // logs in with a code from konto.
      const user = await dataApi.createFoodTruckUser({ email: p.email, first_name: p.first_name, last_name: p.last_name }, anv)
      try {
        await dataApi.createFoodTruck({ name: p.foodtruck_name, ...(p.description ? { description: p.description } : {}), user: user.data.id }, anv)
      } catch (e) {
        // Don't leave a Foodtrucker role without a foodtruck behind (the account in konto stays)
        await dataApi.deleteFoodTruckUser(user.data.id, anv).catch(() => {})
        throw e
      }
      return { ok: true, message: `${p.foodtruck_name} är skapad. Ägaren loggar in med en kod som skickas till ${p.email}, på ${appVard()}.` }
    }
    case "set_foodtruck_active": {
      await dataApi.setFoodTruckActive(String(p.foodtruck_id), p.active, anv)
      return { ok: true, message: p.active ? "Foodtrucken är aktiverad." : "Foodtrucken är inaktiverad." }
    }
    case "delete_foodtrucker": {
      const truck = data.foodtrucks.find((t) => Number(t.id) === p.foodtruck_id)
      await dataApi.deleteFoodTruck(String(p.foodtruck_id), anv)
      if (p.delete_user && truck?.user?.id) {
        try {
          await dataApi.deleteFoodTruckUser(truck.user.id, anv)
        } catch {
          return { ok: true, message: "Foodtrucken är borttagen, men rollen kunde inte tas bort från kontot (det är kanske inte ett foodtrucker-konto)." }
        }
      }
      // The account in konto is never deleted, only its Foodtrucker role (a1 6b)
      return { ok: true, message: `${truck?.name ?? "Foodtrucken"} är borttagen${p.delete_user ? ", och kontot har inte längre rollen Foodtrucker" : ""}.` }
    }
  }
}
