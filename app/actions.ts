'use server'

// Serveråtgärderna (C2, konto specs/c2-foodtruck.md). Varje exporterad åtgärd börjar med inloggad() eller kravAdmin()
// (lib/anvandare.ts), som prövar konto:s signatur själv, innan något anrop görs mot data-api. tests/actions.test.mjs
// läser filen och kontrollerar det. Admin-åtgärderna (F45) börjar med kravAdmin().
// Relativa importer med .ts och next/*.js: filen laddas också av proven (node --test).
import { revalidatePath, revalidateTag } from 'next/cache.js'
import { inloggad, kravAdmin, Nekad, type Anvandare } from '../lib/anvandare.ts'
import { dataApi, DataApiFel } from '../lib/data-api.ts'
import { slotTypeFromHour } from '../lib/booking-rules.ts'
import { logCancellation, type BookingSnapshot } from '../lib/public-data.ts'
import { skickaBokningsbekraftelse } from '../lib/bokningsmejl.ts'

/** Svaret från varje åtgärd, som förut: { success, data?, error? }. `status` är 401/403 (Nekad), 400/403/409 (appens
 *  egna kontroller) eller data-api:s status. */
type Svar = { success: boolean; data?: any; error?: string; status?: number; warning?: string }
type Fel = { success: false; error: string; status?: number }

/** Ett fel som svar. Nekad (401/403) och data-api:s status följer med, så att sidan och proven ser vad som hände. */
function fel(error: unknown, fallback: string): Fel {
  if (error instanceof Nekad) return { success: false, error: error.message, status: error.status }
  if (error instanceof DataApiFel) return { success: false, error: error.message, status: error.status }
  return { success: false, error: error instanceof Error ? error.message : fallback }
}

/** Den egna vagnen, eller null (Head of Foodtruck har ingen). */
async function egenVagn(anv: Anvandare) {
  const response = await dataApi.getFoodTruckByUser(anv)
  return response.data && response.data.length > 0 ? response.data[0] : null
}

const sammaId = (a: unknown, b: unknown) => a !== null && a !== undefined && String(a) === String(b)

/**
 * Den inloggade, ur konto:s rubriker. Inget anrop mot data-api: rollen kommer ur X-User-Role.
 * Formen är densamma som förut (first_name, role.name, isAdmin), så att sidorna fungerar som de gjorde.
 */
export async function getCurrentUserWithRole(): Promise<Svar> {
  try {
    const anv = await inloggad()
    return {
      success: true,
      data: {
        id: anv.id,
        email: anv.email,
        first_name: anv.name,
        last_name: '',
        role: { name: anv.roll },
        isAdmin: anv.admin,
      },
    }
  } catch (error) {
    return fel(error, 'Failed to get user data')
  }
}

/**
 * Get user's food truck
 */
export async function getUserFoodTruck(): Promise<Svar> {
  try {
    const anv = await inloggad()
    return { success: true, data: await egenVagn(anv) }
  } catch (error) {
    console.error('Get food truck error:', (error as Error).message)
    return fel(error, 'Failed to get food truck data')
  }
}

/** Fälten en foodtruckare får ändra på sin egen vagn (F16). Aldrig `user` eller `active`. */
const EGNA_FALT = ['name', 'description', 'image'] as const

/**
 * Update the user's own food truck (F16): bara den egna vagnen, och bara namn, beskrivning och bild.
 */
export async function updateFoodTruck(id: string, data: any): Promise<Svar> {
  try {
    const anv = await inloggad()
    const falt = Object.keys(data ?? {})
    if (falt.some((f) => !(EGNA_FALT as readonly string[]).includes(f))) {
      return { success: false, error: 'Bara namn, beskrivning och bild kan ändras här', status: 400 }
    }
    const vagn = await egenVagn(anv)
    if (!vagn || !sammaId(vagn.id, id)) {
      return { success: false, error: 'Du kan bara ändra din egen foodtruck', status: 403 }
    }
    const response = await dataApi.updateFoodTruck(String(vagn.id), data, anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Update food truck error:', (error as Error).message)
    return fel(error, 'Failed to update food truck')
  }
}

/**
 * Upload image (food truck image or document file). Always to the foodtruck folder.
 */
export async function uploadFoodTruckImage(formData: FormData): Promise<Svar> {
  try {
    const anv = await inloggad()
    const fileResponse = await dataApi.uploadFile(formData, anv)
    if (!fileResponse || !fileResponse.data || !fileResponse.data.id) {
      throw new Error('File upload failed')
    }
    return { success: true, data: fileResponse.data }
  } catch (error) {
    console.error('Image upload error:', (error as Error).message)
    return fel(error, 'Failed to upload image')
  }
}

/**
 * Get food truck bookings
 */
export async function getFoodTruckBookings(foodTruckId: string): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getFoodTruckBookings(foodTruckId, anv)
    revalidateTag(`bookings-${foodTruckId}`)
    revalidateTag('bookings')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get bookings error:', (error as Error).message)
    return fel(error, 'Failed to get bookings')
  }
}

/**
 * Get booking rules
 */
export async function getBookingRules(): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getBookingRules(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get booking rules error:', (error as Error).message)
    return fel(error, 'Failed to get booking rules')
  }
}

/**
 * Get all spaces
 */
export async function getAllSpaces(): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getSpaces(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get spaces error:', (error as Error).message)
    return fel(error, 'Failed to get spaces')
  }
}

/**
 * Get all food trucks
 */
export async function getAllFoodTrucks(): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getFoodTrucks(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get food trucks error:', (error as Error).message)
    return fel(error, 'Failed to get food trucks')
  }
}

/**
 * Get spaces with bookings for a date range
 */
export async function getSpacesWithBookings(startDate: string, endDate: string): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getSpacesWithBookings(startDate, endDate, anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get spaces with bookings error:', (error as Error).message)
    return fel(error, 'Failed to get spaces with bookings')
  }
}

/**
 * Get all bookings for a date range
 */
export async function getBookingsForDateRange(startDate: string, endDate: string): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getBookingsForDateRange(startDate, endDate, anv)
    const startDateFormat = new Date(startDate).toISOString().split('T')[0]
    const endDateFormat = new Date(endDate).toISOString().split('T')[0]
    revalidateTag(`bookings-range-${startDateFormat}-${endDateFormat}`)
    revalidateTag('bookings')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get bookings error:', (error as Error).message)
    return fel(error, 'Failed to get bookings')
  }
}

/**
 * Get blocked dates for spaces (for any authenticated user)
 */
export async function getSpaceBlockedDates(): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getSpaceBlockedDates(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get blocked dates error:', (error as Error).message)
    return fel(error, 'Failed to get blocked dates')
  }
}

/**
 * Create a new booking. F16: bara för den egna vagnen. Efter en lyckad bokning skickas bekräftelsen (lib/bokningsmejl.ts),
 * utan att bokningen väntar på den eller kan stoppas av den.
 */
export async function createBooking(bookingData: {
  foodtruck: string;
  space: string;
  start: string;
  end: string;
}): Promise<Svar> {
  try {
    const anv = await inloggad()

    const rules = (await dataApi.getBookingRules(anv)).data
    if (!rules) {
      return { success: false, error: 'Failed to check booking rules' }
    }

    // F16: vagnen i bokningen ska vara användarens egen. Annars 403, och inget skrivs.
    const foodTruck = await egenVagn(anv)
    if (!foodTruck) {
      return { success: false, error: 'Failed to get food truck information' }
    }
    if (!sammaId(foodTruck.id, bookingData?.foodtruck)) {
      return { success: false, error: 'Du kan bara boka för din egen foodtruck', status: 403 }
    }
    // Bara de fyra fälten går vidare, med den egna vagnens id.
    bookingData = { foodtruck: String(foodTruck.id), space: String(bookingData.space), start: String(bookingData.start), end: String(bookingData.end) }

    const now = new Date()
    const bookingsResult = await dataApi.getFoodTruckBookings(String(foodTruck.id), anv)
    const futureBookings = (bookingsResult.data || []).filter((booking: any) => new Date(booking.start) > now)

    const bookingStart = new Date(bookingData.start)
    const hoursUntilBooking = (bookingStart.getTime() - now.getTime()) / (1000 * 60 * 60)
    const isLastMinuteBooking = hoursUntilBooking <= rules.last_minute_booking_hours

    // Only apply the maximum booking limit if this is NOT a last-minute booking
    if (futureBookings.length >= rules.maximum_future_bookings && !isLastMinuteBooking) {
      return {
        success: false,
        error: `You already have ${rules.maximum_future_bookings} future bookings, which is the maximum allowed. You can still make last-minute bookings (within ${rules.last_minute_booking_hours} hours of the start time).`
      }
    }

    // Check that booking is not too far in the future
    const bookingStartDate = new Date(bookingData.start)
    const maxAllowedDate = new Date()
    maxAllowedDate.setDate(maxAllowedDate.getDate() + rules.maximum_days_ahead)
    if (bookingStartDate > maxAllowedDate) {
      return {
        success: false,
        error: `Bookings can only be made up to ${rules.maximum_days_ahead} days in advance`
      }
    }

    // Normalize end date: if end is before start, the slot spans midnight — add one day
    const bookingEndDate = new Date(bookingData.end)
    if (bookingEndDate <= bookingStartDate) {
      bookingEndDate.setDate(bookingEndDate.getDate() + 1)
      bookingData = { ...bookingData, end: bookingEndDate.toISOString() }
    }

    const bookingDate = bookingData.start.split('T')[0] // Extract YYYY-MM-DD

    // Enforce the space's seasonal booking window (bookable_from / bookable_to).
    // Either bound may be null = open-ended. Compared as plain yyyy-MM-dd strings.
    let space: any = null
    try {
      space = (await dataApi.getSpace(bookingData.space, anv)).data
      const from: string | null = space?.bookable_from ? String(space.bookable_from).slice(0, 10) : null
      const to: string | null = space?.bookable_to ? String(space.bookable_to).slice(0, 10) : null
      if ((from && bookingDate < from) || (to && bookingDate > to)) {
        const sv = (d: string) => d.split('-').reverse().join('/') // yyyy-MM-dd → dd/MM/yyyy
        const window = from && to ? `${sv(from)}–${sv(to)}` : from ? `från ${sv(from)}` : `till ${sv(to!)}`
        return {
          success: false,
          error: `Denna plats är endast bokningsbar ${window}`
        }
      }
    } catch (e) {
      console.error('Seasonal window check failed (allowing booking):', (e as Error).message)
    }

    // Morning slot is 06:00-15:00, Evening slot is 16:00-03:00 (lib/booking-rules.ts)
    const timeSlot = slotTypeFromHour(bookingStartDate.getHours())
    const blockedCheck = await dataApi.isSpaceBlocked(bookingData.space, bookingDate, timeSlot, anv)
    if (blockedCheck.blocked) {
      return {
        success: false,
        error: blockedCheck.reason
          ? `Denna plats är spärrad: ${blockedCheck.reason}`
          : 'Denna plats är spärrad för det valda datumet'
      }
    }

    // Check for overlapping bookings on the same space and time slot
    const overlapCheck = await dataApi.checkOverlappingBookings(bookingData.space, bookingData.start, bookingData.end, anv)
    if (overlapCheck.data && overlapCheck.data.length > 0) {
      const bookedBy = overlapCheck.data[0].foodtruck?.name || 'en annan foodtruck'
      return {
        success: false,
        error: `Denna plats är redan bokad av ${bookedBy} för den valda tiden`
      }
    }

    const response = await dataApi.createBooking(bookingData, anv)

    // Bekräftelsen: kastar aldrig, och bokningen väntar inte på SMTP. Ett fel blir en LARM-rad på stderr.
    const skapad = response.data ?? {}
    void skickaBokningsbekraftelse(anv, {
      id: skapad.id ?? '',
      foodtruck: foodTruck.name ?? '',
      plats: { id: bookingData.space, name: space?.name ?? '', description: space?.description ?? null },
      start: skapad.start ?? bookingData.start,
      end: skapad.end ?? bookingData.end,
    })

    revalidateTag('bookings')
    revalidatePath('/booking')
    revalidatePath('/')

    return { success: true, data: response.data }
  } catch (error) {
    console.error('Create booking error:', (error as Error).message)
    return fel(error, 'Failed to create booking')
  }
}

/**
 * Cancel a booking. F46: bara en bokning på den egna vagnen. Bokningen läses först och loggas efteråt av den som
 * avbokar (lib/public-data.ts), så att /idag kan visa "var bokad här, togs bort …".
 */
export async function cancelBooking(bookingId: string): Promise<Svar> {
  try {
    const anv = await inloggad()

    const vagn = await egenVagn(anv)
    if (!vagn) {
      return { success: false, error: 'Unable to verify ownership of this booking' }
    }
    const snapshot = (await dataApi.getBookingSnapshot(bookingId, anv)).data as BookingSnapshot | undefined
    if (!snapshot || !sammaId(snapshot.foodtruck?.id, vagn.id)) {
      return { success: false, error: 'Du kan bara avboka din egen foodtrucks bokningar', status: 403 }
    }

    await dataApi.deleteBooking(String(snapshot.id), anv)
    await logCancellation(snapshot, anv)

    revalidateTag('bookings')
    revalidatePath('/booking')
    revalidatePath('/')

    return { success: true }
  } catch (error) {
    console.error('Cancel booking error:', (error as Error).message)
    return fel(error, 'Failed to cancel booking')
  }
}

// ============================================
// Admin functions (Head of Foodtruck). Varje åtgärd börjar med kravAdmin() (F45).
// ============================================

/**
 * Get all food trucks with users (admin only)
 */
export async function adminGetAllFoodTrucks(): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.getAllFoodTrucksWithUsers(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin get food trucks error:', (error as Error).message)
    return fel(error, 'Failed to get food trucks')
  }
}

/**
 * Toggle food truck active status (admin only)
 */
export async function adminSetFoodTruckActive(id: string, active: boolean): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.setFoodTruckActive(id, active, anv)
    revalidatePath('/admin')
    revalidateTag('foodtrucks')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin set food truck active error:', (error as Error).message)
    return fel(error, 'Failed to update food truck')
  }
}

/**
 * Delete a food truck (admin only). Optionally also removes the Foodtrucker role from its account (the account in konto
 * is never deleted).
 */
export async function adminDeleteFoodTruck(id: string, deleteUser: boolean = false, userId?: string): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    await dataApi.deleteFoodTruck(id, anv)

    if (deleteUser && userId) {
      try {
        await dataApi.deleteFoodTruckUser(userId, anv)
      } catch (userError) {
        console.error('Failed to remove the foodtrucker role:', (userError as Error).message)
        return {
          success: true,
          warning: 'Foodtruck borttagen, men kunde inte ta bort användarens roll'
        }
      }
    }

    revalidatePath('/admin')
    revalidateTag('foodtrucks')
    return { success: true }
  } catch (error) {
    console.error('Admin delete food truck error:', (error as Error).message)
    return fel(error, 'Failed to delete food truck')
  }
}

/**
 * Update a food truck (admin only)
 */
export async function adminUpdateFoodTruck(id: string, data: { name?: string; description?: string }): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.updateFoodTruck(id, data, anv)
    revalidatePath('/admin')
    revalidateTag('foodtrucks')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin update food truck error:', (error as Error).message)
    return fel(error, 'Failed to update food truck')
  }
}

type SpaceLocation = { type: "Point"; coordinates: [number, number] } | null
type SpaceTimeSlot = { start: string; end: string; description?: string }
type SpaceData = {
  name?: string
  description?: string | null
  location?: SpaceLocation
  time_slots?: SpaceTimeSlot[]
  bookable_from?: string | null
  bookable_to?: string | null
}

/**
 * Update a space (admin only): name, description, location (GeoJSON Point),
 * time_slots, and the seasonal window. Pass `null` to clear a nullable field.
 */
export async function adminUpdateSpace(id: string, data: SpaceData): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.updateSpace(id, data, anv)
    revalidatePath('/admin')
    revalidatePath('/booking')
    revalidateTag('bookings')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin update space error:', (error as Error).message)
    return fel(error, 'Failed to update space')
  }
}

/**
 * Create a space (admin only).
 */
export async function adminCreateSpace(data: SpaceData): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.createSpace(data, anv)
    revalidatePath('/admin')
    revalidatePath('/booking')
    revalidateTag('bookings')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin create space error:', (error as Error).message)
    return fel(error, 'Failed to create space')
  }
}

/**
 * Delete a space (admin only). F15: a space with bookings is not deleted (409), past bookings included.
 */
export async function adminDeleteSpace(id: string): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    // Alla bokningar på platsen, med den form överlappskontrollen redan använder (ingen ny frågeform).
    const bokningar = await dataApi.checkOverlappingBookings(id, '2000-01-01T00:00:00', '2100-01-01T00:00:00', anv)
    if (bokningar.data && bokningar.data.length > 0) {
      return { success: false, error: 'Platsen har bokningar och kan inte tas bort', status: 409 }
    }
    await dataApi.deleteSpace(id, anv)
    revalidatePath('/admin')
    revalidatePath('/booking')
    revalidateTag('bookings')
    return { success: true }
  } catch (error) {
    console.error('Admin delete space error:', (error as Error).message)
    return fel(error, 'Failed to delete space')
  }
}

/**
 * Get blocked dates for spaces (admin only)
 */
export async function adminGetSpaceBlockedDates(): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.getSpaceBlockedDates(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin get blocked dates error:', (error as Error).message)
    return fel(error, 'Failed to get blocked dates')
  }
}

/**
 * Create a blocked date for a space (admin only)
 */
export async function adminCreateSpaceBlockedDate(data: {
  space: number;
  date: string;
  time_slot: "morning" | "evening" | "all_day";
  reason?: string;
}): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.createSpaceBlockedDate(data, anv)
    revalidatePath('/admin')
    revalidateTag('blocked-dates')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin create blocked date error:', (error as Error).message)
    return fel(error, 'Failed to create blocked date')
  }
}

/**
 * Delete a blocked date (admin only)
 */
export async function adminDeleteSpaceBlockedDate(id: string): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    await dataApi.deleteSpaceBlockedDate(id, anv)
    revalidatePath('/admin')
    revalidateTag('blocked-dates')
    return { success: true }
  } catch (error) {
    console.error('Admin delete blocked date error:', (error as Error).message)
    return fel(error, 'Failed to delete blocked date')
  }
}

/**
 * Update booking rules including guidelines URL (admin only)
 */
export async function adminUpdateBookingRules(data: {
  maximum_future_bookings?: number;
  maximum_days_ahead?: number;
  last_minute_booking_hours?: number;
  guidelines_url?: string;
}): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.updateBookingRules(data, anv)
    revalidatePath('/admin')
    revalidateTag('booking-rules')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin update booking rules error:', (error as Error).message)
    return fel(error, 'Failed to update booking rules')
  }
}

/**
 * Get foodtruckers without a food truck (for assigning to new food trucks). Admin only.
 */
export async function adminGetUsersWithoutFoodTruck(): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.getUsersWithoutFoodTruck(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin get users without food truck error:', (error as Error).message)
    return fel(error, 'Failed to get users')
  }
}

/**
 * Create a foodtrucker account (admin only), through data-api and konto P3. No password and no mail: the foodtrucker
 * logs in with a code from konto.
 */
export async function adminCreateFoodTruckUser(data: {
  email: string;
  first_name: string;
  last_name: string;
}): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.createFoodTruckUser(
      { email: String(data?.email ?? '').trim().toLowerCase(), first_name: String(data?.first_name ?? ''), last_name: String(data?.last_name ?? '') },
      anv,
    )
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin create food truck user error:', (error as Error).message)
    return fel(error, 'Failed to create user')
  }
}

/**
 * Create a new food truck (admin only)
 */
export async function adminCreateFoodTruck(data: {
  name: string;
  description?: string;
  user: string;
}): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.createFoodTruck(data, anv)
    revalidatePath('/admin')
    revalidateTag('foodtrucks')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin create food truck error:', (error as Error).message)
    return fel(error, 'Failed to create food truck')
  }
}

// ============================================
// Documents functions
// ============================================

/**
 * Get all published documents (for regular users)
 */
export async function getDocuments(): Promise<Svar> {
  try {
    const anv = await inloggad()
    const response = await dataApi.getDocuments(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Get documents error:', (error as Error).message)
    return fel(error, 'Failed to get documents')
  }
}

/**
 * Get all documents for admin (including drafts)
 */
export async function adminGetDocuments(): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.getDocumentsAdmin(anv)
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin get documents error:', (error as Error).message)
    return fel(error, 'Failed to get documents')
  }
}

/**
 * Create a document (admin only)
 */
export async function adminCreateDocument(data: {
  title: string;
  description?: string;
  link_type: 'url' | 'file';
  url?: string;
  file?: string;
}): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.createDocument(data, anv)
    revalidatePath('/admin')
    revalidatePath('/lankar')
    revalidateTag('documents')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin create document error:', (error as Error).message)
    return fel(error, 'Failed to create document')
  }
}

/**
 * Update a document (admin only)
 */
export async function adminUpdateDocument(id: string, data: {
  title?: string;
  description?: string;
  link_type?: 'url' | 'file';
  url?: string;
  file?: string;
  status?: string;
  sort?: number;
}): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    const response = await dataApi.updateDocument(id, data, anv)
    revalidatePath('/admin')
    revalidatePath('/lankar')
    revalidateTag('documents')
    return { success: true, data: response.data }
  } catch (error) {
    console.error('Admin update document error:', (error as Error).message)
    return fel(error, 'Failed to update document')
  }
}

/**
 * Delete a document (admin only)
 */
export async function adminDeleteDocument(id: string): Promise<Svar> {
  try {
    const anv = await kravAdmin()
    await dataApi.deleteDocument(id, anv)
    revalidatePath('/admin')
    revalidatePath('/lankar')
    revalidateTag('documents')
    return { success: true }
  } catch (error) {
    console.error('Admin delete document error:', (error as Error).message)
    return fel(error, 'Failed to delete document')
  }
}
