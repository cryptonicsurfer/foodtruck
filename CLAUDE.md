# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands
- `pnpm dev` - Start development server with turbopack
- `pnpm build` - Build for production
- `pnpm start` - Start production server
- `pnpm lint` - Run ESLint

## Architecture Overview

### Tech Stack
- Next.js 15 with App Router and Turbopack
- React 19 with TanStack Query for data fetching
- Tailwind CSS 4 with shadcn/ui components (Radix UI primitives)
- **Login: konto** (Caddy `forward_auth`, signed `X-User-*` headers). **Data: data-api** in konto mode against the
  database `foodtruck` (C2, konto `specs/c2-foodtruck.md`). Before C2 both were Directus at cms.businessfalkenberg.se;
  **prod still runs the Directus version until the switch in January 2027** (C2's P-steps). Do not deploy this code to
  prod before staging (S5) and the review.
- **Maps: MapLibre GL + OpenFreeMap** (since 2026-10-26, replaced Google Maps
  after its key died). `maplibre-gl` is pinned exactly (`6.13.0`), tiles/style
  from `tiles.openfreemap.org` (OpenStreetMap data) — **no API key, no billing**.
  Everything goes through `lib/maplibre.ts` (`loadMaplibre()`, `MAP_STYLE_URL`);
  switching provider = change that one URL. Coordinates are stored once as a
  PostGIS Point (SRID 4326, GeoJSON `[lng, lat]`).

### Key Architectural Patterns

**Server Actions Pattern**: All data goes through:
1. `app/actions.ts` - Server actions. **Each one starts with `inloggad()` or `kravAdmin()`** (`lib/anvandare.ts`)
   before any call to data-api; every `admin*` action with `kravAdmin()` (F45). `tests/actions.test.mjs` reads the
   file and checks it, and calls every action unsigned (401, 0 data-api calls) and as a foodtrucker (403 for admin).
2. `lib/data-api.ts` - data-api client: `Authorization: Bearer da_foodtruck.…` (`DATA_API_APPNYCKEL`) + `X-User-Id`.
   **Same paths and query strings as before C2** (parity-tested in bf-data-api, `tests/data-api.test.mjs` pins them).
   **Never add a new query form without a parity test in data-api first.** Every function takes an `Anvandare`
   (from `lib/anvandare.ts`), never an id as text: the id comes only from konto's verified headers, never from a
   body, a query string or the assistant's model.

**Authentication (C2)**:
- **konto does the login.** Caddy runs `konto_skydd_<env> foodtruck <port>` on everything except the public paths;
  konto sends `X-User-Id/Email/Name/Role/Org/Typ` + `X-Konto-Tid` + `X-Konto-Sig` (HMAC with `KONTO_APPNYCKEL` over
  app, method, raw path and time, 60 s). Heads of Foodtruck (kommun) log in with intranet SSO, foodtruckers
  (extern) with a code by mail. The app has no login page, no cookies, no passwords, no sessions.
- **The signature is checked twice** (review of konto PR 81, M1 and M2):
  - `middleware.ts` (Next 15.5 Node middleware; **not** `proxy.ts`, which Next 15 ignores) on every path except
    `lib/publika.ts`. No valid signature → 401, no redirect. It also writes `x-foodtruck-metod`, `x-foodtruck-vag`
    and `x-foodtruck-intern` (HMAC) so actions know the raw path; incoming `x-foodtruck-*` are stripped.
  - `lib/anvandare.ts` `inloggad()` in every server action and route handler: checks konto's signature itself over
    the method and path middleware wrote. A server action is chosen by the `Next-Action` header, not by the path, so
    `POST /idag` with an action id reaches action code without middleware checking anything (t21).
- **Public paths** (`lib/publika.ts`, same list as the Caddy block): `/idag`, `/_next/static/*`, `/favicon.ico`,
  `/icon*`, `/apple-touch-icon*`, `/robots.txt`, `/manifest*`. Exact raw match: `/IDAG`, `/%69dag`, `/idag%2f..` are
  not public. `/lankar` and `/_next/image` are **not** public. `/assets/*` never reaches the app (Caddy → data-api).
- **Roles:** `X-User-Role` is exactly `Head of Foodtruck` (admin) or `Foodtrucker` (no rename, C2-5). Any other role,
  or a service account, is not let in. Roles are set in konto (`konto roll`), not in the app.
- **Logout:** `POST /_konto/logga-ut` (Caddy sends `/_konto/*` to konto). `lib/auth-context.tsx` gets the user from
  the server action `getCurrentUserWithRole()`, which reads the headers (no data-api call).
- **Local dev** has no konto in front: every page is 401. Test with `pnpm test` (signed headers in `tests/hjalp.mjs`),
  or against staging.
- `instrumentation.ts` (`lib/startkontroll.ts`) refuses to start without a valid `KONTO_APPNYCKEL` (64 hex),
  `DATA_API_APPNYCKEL` (`da_foodtruck.<43>`) and `DATA_API_URL`, with `FOODTRUCK_MEJL_TILLATNA` set in prod, and
  without it outside prod (prod = APP_URL's host). It then pings `DATA_API_URL/server/ping` and logs the result
  (never stops the start). Prod's compose joins the external network `foodtruck-data` (created by data-api).
- **Booking is owner-only** (F16): `createBooking` refuses a booking for any truck but the caller's own (403), and
  sends only `foodtruck/space/start/end`. `/booking` only works for a user with a linked `foodtruck` (Foodtrucker).
  Head of Foodtruck has **no** foodtruck — the page shows an amber "ingen foodtruck kopplad" banner. `updateFoodTruck`
  (own truck) accepts only `name`, `description`, `image` — never `user` or `active` (400). `cancelBooking` checks
  the booking's truck is the caller's own (F46, 403). `adminDeleteSpace` refuses a space with bookings (F15, 409).
  data-api has the same rules (F16 as a rule in data-api's per-app list).
- **Who can create whom:** Head of Foodtruck creates foodtruckers in `/admin` and with the assistant: `POST /users`
  through data-api → konto P3 creates an **external** account with the Foodtrucker role (`FOODTRUCKER_ROLL_ID` in
  `lib/data-api.ts`, the one place the id lives), **no password, no mail**: the foodtrucker logs in with a code.
  Removing a foodtrucker removes the **role** (`DELETE /users/<id>` → P3); the konto account is never deleted. Heads
  of Foodtruck are given the role in konto (`konto roll`), not in the app. Blocking and unblocking: `konto häv-spärr`
  in the terminal (C2-6).
- **Email**: the app sends one mail itself, the **booking confirmation** (`lib/bokningsmejl.ts`, SMTP client
  `lib/mejl/smtp.ts` from the auth-epostkod skill, port 587 STARTTLS only, same `send@` mailbox and `SMTP_*` names as
  konto). Sent after a successful booking, never awaited by it; a failure never stops the booking and gives a
  `LARM: …` line on stderr (no addresses). Caps: 20 per user and day, 200 per day for the app (in memory, reset on
  restart; the mailbox is shared with konto's login codes). `FOODTRUCK_MEJL_TILLATNA` (staging only) limits who gets
  mail. Login codes are konto's mail.

**Provider Hierarchy** (in `app/layout.tsx`):
```
QueryProvider → AuthProvider
```
The shadcn `<Toaster />` is also mounted in `app/layout.tsx` (after the
providers). It must stay mounted — without it, every `toast()` call across the
app silently does nothing (see Gotchas).

### Data schema (database `foodtruck`, read and written through data-api)

**Collections:**
- `foodtrucks` - id, name, user (FK to `users`, mirrored from konto by data-api), bookings relation
- `spaces` - id, name, location (PostGIS Point, SRID 4326, `[lng, lat]`; spaces without it just don't get a map marker — booking still works via the list), time_slots, bookings relation, `bookable_from`/`bookable_to` (date, nullable — seasonal booking window; null = always bookable)
- `foodtruck_bookings` - id, foodtruck (FK), space (FK), start, end datetimes
- `foodtruck_rules` - Booking rules (max_future_bookings, max_days_ahead, last_minute_booking_hours)
- `space_blocked_dates` - id, space (FK), date (`yyyy-MM-dd`), time_slot (`morning` | `evening` | `all_day`), reason?, status (`published` | `archived`). Admin-managed; `createBooking()` rejects bookings via `isSpaceBlocked()` before they're created. Independent of `foodtruck_rules`.

**Key Relationships:**
- Food truck owners (konto accounts with the Foodtrucker role) have one food truck
- Food trucks and spaces have many bookings
- Each booking links one food truck to one space for a time period

### Admin: assistant (`/admin` → "Assistent" button)

Free-text chat for Head of Foodtruck: proposes blocks, unblocks, space edits, new
spaces (geocoded via Nominatim), aliases, rule changes, new/deactivated/deleted
foodtruckers — every change is a **confirm card**, nothing is written before
Bekräfta. Spec: `specs/admin-assistent.md`. Code: `lib/assistant/*`,
`components/admin-assistant.tsx`, routes `app/api/admin-assistant/{,confirm,status}`.
- **Every route starts with `guard()`** (`lib/assistant/guard.ts`): kill switch
  (`ASSISTANT_ENABLED=1`, else 404) → same-origin → `kravAdmin()` (konto's signature,
  401; not Head of Foodtruck, 403) → per-user hourly cap. A new assistant route
  without it is a bug.
- **Changes run as the user** (X-User-Id) at Bekräfta. The log
  `foodtruck_assistant_actions` is written with the Head's **own id** through data-api
  (C2-4; no service account, no static token); data-api lets them read and update only
  their own rows. Bekräfta claims a row (`pending` → `confirming`) under an in-process
  lock, so a double click can't run it twice. `create_foodtrucker` sends no password
  mail; `delete_foodtrucker` removes the truck and the role, never the account. Confirm re-runs `analyzeImpact()`; if warnings changed, a new
  card is shown and nothing runs.
- **Rules live in `lib/foodtruck-policy.ts`** (plain data, `stopp`/`varning`). New
  rules from Gata & trafik → edit there, `pnpm test`, deploy.
- **Schema** (log collection, `spaces.address`, `spaces.aliases`) was created in
  Directus by `ops/directus/assistant-schema.sh` before C2 and travels to the database
  `foodtruck` with the dump. The script is kept for the rollback window only.
- Model chain: TensorX DeepSeek (`LLM_*`) → Mistral fallback, plain `fetch` (no SDK).
  The system prompt must stay identical between turns (prefix cache); today's date
  rides on the user message.

### Public control page (`/idag`) + cancellation log

Open page, no login, for police and parking officers: per space and day, which foodtruck
is booked — and which bookings were **cancelled, and when** ("var bokad här, bokningen
togs bort 28 juli 12:09"). Views per space and per foodtruck, search, "Närmast mig"
(browser geolocation against `spaces.location`), map link. Hidden from search engines
(robots meta + `X-Robots-Tag` in `next.config.ts`). Foodtruck names only, never owners.
- Code: `app/idag/page.tsx`, `components/public-schedule.tsx`, pure logic + tests in
  `lib/public-schedule.ts`, data access in `lib/public-data.ts`.
- **Off unless `PUBLIC_SCHEDULE_ENABLED=1`** (404).
- **Reads are anonymous through data-api** (C2-4): no `Authorization`, no `X-User-Id`.
  data-api then applies only the read rules of the policy "Foodtruck public schedule",
  same field list as before (no `foodtrucks.user`, no contact details). Images are
  `/assets/<id>` on the own host. `/idag` works when konto is down.
- **Cancellations are hard deletes**, so `cancelBooking()` reads the booking first and
  writes it to `foodtruck_cancelled_bookings` after the delete, **as the user who
  cancels** (X-User-Id; foodtruckers only for their own truck, a rule in data-api). This
  happens whether `/idag` is on or not. A failed log write never stops a cancellation.
- If data-api can't be read the page shows an error, **never an empty list** — "no
  booking" would be a false answer to an officer on site.
- A pass running past midnight (10–03) shows under its start date, and under "today"
  while it is still running.
- **Before C2** (prod until January 2027): live since 2026-11-16 (PR #19) with the service
  account. **Kept in Directus until C2's P8**, when the tokens are revoked (review B7). Rows
  created in prod Directus by the schema script (not in git): policy "Foodtruck public schedule" `fdfc5d3d-75b6-4178-b5ec-1d5503c46740`,
  role with the same name `f885d19f-39cb-42df-9256-55024517c556`, `directus_access`
  `9382f770-99ec-4153-93c3-b6793a365ab7`, user `2388698b-266e-433b-9798-66061e7406b9`,
  `directus_permissions` id **329–334** (read on spaces, foodtrucks, foodtruck_bookings,
  space_blocked_dates; create + read on the log). No existing role, policy or permission
  was changed. Undo: `public-schedule-schema.sh prod revert` (deletes the log too).
- The old token (`PUBLIC_SCHEDULE_TOKEN`) is in prod's pre-C2 `.env` and in
  `glsfbg:~/.foodtruck-public-token-prod` (600). C2 code does not use it; P8 revokes it and
  deletes the file. Same for `ASSISTANT_DIRECTUS_TOKEN`.
- The log holds 250 imported rows from 2026 (`source = logg`, rebuilt from Directus'
  activity log); rows written by the app have `source = app`. The page only shows
  14 days back (`DAYS_BACK`), the older rows are there as a record.
- `spaces.address` was filled in by hand 2026-11-16 (street from the coordinate). The
  script's `addresses-apply` puts central spaces in "Skrea Strand" — check its
  suggestions before saving them.
- The script was run straight against prod: Directus staging was not running on glsfbg
  (see bf-ops `ops/directus-staging.md` to bring it up).
- **Not yet seen in prod:** a row with `source = app`, i.e. a real cancellation made in
  the app by a foodtruck account. The read and the write were each tried with the
  service account.

### Admin: schedule / parking-officer overview (`/admin` → "Schema")

Leftmost admin tab. A read-only roster so a parking officer (parkeringsvakt) can
see, per day and space, which foodtruck gets to stand where. Bookings (today →
+12 months) are lazy-loaded via `getBookingsForDateRange()` the first time the
tab is opened (and re-fetchable with "Uppdatera"). NB: that Directus query is
pinned to `sort=start&limit=-1` — without `limit=-1` Directus caps at 100 rows,
which silently dropped whole days from busy ranges. Date and slot are parsed
straight from the raw start string (`start.slice(0,10)` / hour `slice(11,13)`),
not `new Date()`, to avoid timezone midnight-shifts. Filters: from-date (default
today), optional to-date, and space. Rows are grouped by date (ascending),
then sorted by space name then slot. Slot is derived from the booking start hour
(`<16` → morning, else evening — same rule as `available-slots-dialog.tsx`),
shown as an amber Sun / indigo Moon badge. Each row shows a foodtruck image
thumbnail (Directus `?width=88&height=88&fit=cover`) + space + foodtruck name +
slot. Rows are buttons: tapping one opens a preview Dialog (`scheduleDetail`
state) with the full foodtruck info — hero image, name, description, owner +
email (mailto), total booking count — plus the booking's date/space/slot, so the
officer never has to leave `/admin`. Image/owner/description come from the
already-loaded `adminGetAllFoodTrucks()` data (matched by id via
`foodTruckById`), not from the booking query — no change to the shared
`getBookingsForDateRange()`. The preview Dialog can grow tall (long
descriptions), so it uses the tall-dialog centering fix (see Gotchas):
`style={{ maxHeight: "92vh", translate: "none", transform: "translate(-50%,-50%)" }}`
with `flex flex-col`, a `shrink-0` hero image, and a `flex-1 min-h-0
overflow-y-auto` scrollable body.

### Admin: space management (`/admin` → "Platser")

Full space CRUD in-app so colleagues never need Directus for spaces. The
"Platser" tab lists spaces (coordinate-set?, # time_slots, season summary) with
**Skapa plats** / **Redigera** / **Ta bort**. Create/edit open `SpaceDialog`
(`components/space-dialog.tsx`): name, description, a **MapLibre
click-to-set coordinate picker** (`components/space-location-picker.tsx`), a `time_slots` editor (rows of `HH:MM` start/end + description),
and the seasonal window. Saves go through `adminCreateSpace` / `adminUpdateSpace`
(broadened to name/description/location/time_slots/bookable_*). `location` is
written as a GeoJSON `Point` `{type:"Point", coordinates:[lng,lat]}`; read back
the same way (`coordinates[1]`=lat). Delete uses `<ConfirmDialog>` with
`requireText="bekräfta"` (`adminDeleteSpace`; fails if bookings reference it).
Permissions: the "Head of food truck spaces" policy grants create/update/delete
on spaces; regular "Food truck" policy is read-only.

**Seasonal window**: `spaces.bookable_from` / `bookable_to` (date, nullable;
null = always bookable), edited in `SpaceDialog` behind a "Begränsa bokningsbar
period" checkbox (unchecked = no limit — avoids Safari painting today into an
empty `<input type=date>`). The booking page disables out-of-window slots
(`seasonStatus()`, amber "Bokningsbar DD/MM–DD/MM") and `createBooking()`
enforces it server-side. All date comparisons use raw `yyyy-MM-dd` strings.

### Admin: booking rules (`/admin` → "Inställningar")

The `foodtruck_rules` singleton (max future bookings, max days ahead,
last-minute hours) is **editable in-app** via `adminUpdateBookingRules()` —
no longer Directus-only. Save routes through a plain `<ConfirmDialog>` ("vill du
göra dessa ändringar?"). The "Head of food truck spaces" policy grants
`foodtruck_rules.update`.

**Confirm pattern**: `components/confirm-dialog.tsx` — reusable; `requireText`
forces typing an exact word (e.g. "bekräfta") before the confirm button enables.
Used for destructive actions; plain (no `requireText`) for sensitive saves.

**Why a Directus restart was needed once:** the two columns + their
`directus_fields` rows were added straight to the DB via SQL (to avoid touching
the shared CMS through its API mid-session). Directus loads its schema at boot
and won't notice direct DB schema changes until restarted — so a one-time
`docker restart directus-directus-1` was required to expose the fields (this
briefly interrupts auth across the whole VPS app fleet — Directus is the shared
auth backend). Future field additions should ideally go through the Directus
admin UI/API instead, which hot-reloads the schema.

### Admin: blocked dates (`/admin` → "Spärrade datum")

The block-date dialog has two modes via a toggle:
- **Spärra dag** — single date via a native date input → one `adminCreateSpaceBlockedDate()`.
- **Spärra period** — `components/multi-date-calendar.tsx`: a month grid (Mon–Sun headers, ISO week numbers, browse months with arrows). Two pick modes: **Från–till** (default — first click sets a start day, second click adds every day in between, also across months; past and already-blocked days are skipped; hover previews the range) and **Enskilda dagar** (click-per-day toggle). Clicking a selected day deselects it. Existing bookings for the chosen space are highlighted amber with a hover tooltip (foodtruck @ space); already-blocked dates are struck through and unselectable. If the selection includes booked days, an amber warning lists them — **blocking never cancels an existing booking**, so the admin must deselect those days or contact the truck. Save loops `adminCreateSpaceBlockedDate()` once per selected day. Bookings are loaded via `getBookingsForDateRange()` (today → +18 months) when a space is selected.

**One rule set, in one file: `lib/booking-rules.ts`.** A slot is blocked if a non-archived `space_blocked_dates` row exists for that space + date with `time_slot` = `all_day` or the slot's own type (`morning` = start hour < 16, else `evening`); the seasonal window (`seasonStatus`) lives there too. Every reader imports it: `createBooking()` → `isSpaceBlocked()` (authoritative, per-date query), `/booking`, the space details page `/spaces/[id]` and `available-slots-dialog.tsx` (currently unused). **Any new view that offers a "Book" button must use these helpers** — `/spaces/[id]` used to ignore blocks and season entirely and showed blocked days as "Tillgänglig" (server still refused the booking; fixed 2026-10-26). The UI reads the full list via `getSpaceBlockedDates()`, which **must keep `limit=-1`** — without it Directus returns 100 rows, and with 500+ blocks sorted by date the newest ones silently vanished from admin and the booking UI (2026-10-26: Klittervägen C/D looked "unsaved", admins re-entered them and created duplicates). The server check was never affected.

### Deployment
- Self-hosted on the **`glsfbg` VPS** in Docker behind Caddy (migrated off
  Frej's Vercel 2026-06-18). See `DEPLOY.md` for the full runbook.
- Production URL: `https://foodtruck.businessfalkenberg.se`
- Container `foodtruck`, host `127.0.0.1:3009` → container `:3000`
- **We run on our own repo now — Frej has left.** Single git remote:
  `origin` → `cryptonicsurfer/foodtruck` (since ~2026-10; the old two-remote
  setup with `fork` + Frej's `frejandreassen/foodtruck` upstream is gone).
- To deploy changes: branch → PR on `cryptonicsurfer/foodtruck` → squash-merge,
  then `ssh -A glsfbg "cd ~/foodtruck && git pull && docker compose up -d --build"`
  (the VPS `~/foodtruck` clone tracks the same repo).
- Frej's old Vercel deploy (`foodtruck-zeta.vercel.app`) is orphaned — no DNS
  points to it, and we no longer maintain that pipeline.

### Environment Variables
See `.env.example`. Build-args (inlined): `APP_URL`, `NEXT_PUBLIC_APP_URL`. Runtime only: `KONTO_APPNYCKEL`,
`DATA_API_URL`, `DATA_API_APPNYCKEL`, `SMTP_HOST/PORT/USER/PASSWORD/FROM/EHLO`, `FOODTRUCK_MEJL_TILLATNA` (staging
only), `LLM_*`, `MISTRAL_API_KEY`, `ASSISTANT_ENABLED`, `PUBLIC_SCHEDULE_ENABLED`. Gone with C2: `DIRECTUS_URL`,
`NEXT_PUBLIC_DIRECTUS_URL`, `ASSISTANT_DIRECTUS_TOKEN`, `PUBLIC_SCHEDULE_TOKEN`.

### Images and documents
`/assets/<id>` on the app's own host (Caddy → data-api, which resizes with `?width=&height=&fit=`), helpers in
`lib/assets.ts`. `next/image` uses the custom loader `lib/bild-loader.ts` (never `/_next/image`); no remote hosts.
`documents.file` may come as an object or as a bare id: use `filId()`.

## Code Conventions
- Use `@/` absolute imports
- Use `cn()` utility from `lib/utils.ts` for Tailwind class merging
- Named exports for components
- UI primitives in `/components/ui`, feature components in `/components`
- Server actions return `{ success: boolean, data?: T, error?: string }`

## Gotchas

- **`<Toaster />` must stay mounted in `app/layout.tsx`.** It was historically
  missing (a dead `<div id="toast-container" />` placeholder sat there instead),
  which made **every** `toast()` in the app silently no-op — booking success,
  errors, validation, all invisible. If toasts stop showing, check the layout first.

- **MapLibre worker is served from `public/`.** maplibre-gl v6 locates its web
  worker via `import.meta.url`, which breaks once Next bundles it. `pnpm dev`/`pnpm
  build` first run `scripts/copy-maplibre-worker.mjs` (copies
  `maplibre-gl-worker.mjs` into `public/`, gitignored) and `loadMaplibre()` calls
  `setWorkerUrl()`. Running `next build` directly skips the copy → maps break.
  Upgrading maplibre-gl: bump the exact version, check the new transitive deps'
  publish dates (pnpm 10.15 has no `minimumReleaseAge`; fresh ones are pinned in
  `pnpm.overrides`), rebuild.

- **MapLibre container needs inline width/height.** `maplibre-gl.css` sets
  `.maplibregl-map { position: relative }`, which beats Tailwind v4's layered
  `absolute inset-0` → the map collapses to 0 px height (markers render, tiles
  don't). Size the container with `style={{ height: "100%", width: "100%" }}`
  inside a sized wrapper, as in `spaces-map.tsx`.

- **If a CSP is ever added for foodtruck in Caddy** (it has none today), allow
  `connect-src https://tiles.openfreemap.org` and `img-src` for the same host, or
  the map renders blank. The worker is same-origin, so no `blob:` is needed.

- **Google Maps is gone (2026-10-26).** The old key (`AIza…Xo6w`, Frej's
  `falkenbergcloud` project) went invalid, which is why we switched. The
  `NEXT_PUBLIC_GOOGLE_MAP*` lines were removed from the VPS `.env` the same day.

- **(Before C2, while prod still runs Directus) Directus `spaces.location` map widget needs a Caddy CSP exception.** The
  Directus map field uses MapLibre GL, which spawns a `blob:` web worker and
  fetches tile data. The shared `(security_headers)` Caddy snippet has no
  `worker-src blob:` and a locked-down `connect-src`, so the map renders blank
  (controls + attribution show, tiles don't). Fix lives in the VPS
  `/etc/caddy/Caddyfile`: the `cms.businessfalkenberg.se` block has its **own**
  CSP (not `import security_headers`) adding `script-src … blob:`,
  `worker-src 'self' blob:`, and `connect-src … *.tile.openstreetmap.org
  basemaps.cartocdn.com`. Applied via graceful `sudo systemctl reload caddy` (no
  Directus restart, no fleet auth blip). Backup: `~/Caddyfile.bak-mapfix` on the VPS.
  If tiles still fail for a basemap, add that tile host to the cms `connect-src`.

- **Tall dialogs are mis-centered** (Tailwind v4). `components/ui/dialog.tsx` `DialogContent` carries both Tailwind translate utilities (which set the v4 `translate` CSS property) *and* an arbitrary `[transform:translate(-50%,-50%)]`. The two stack to ≈ -100% height, so a dialog near full viewport height gets pushed off the top of the screen. For tall content, override with an inline style that pins it cleanly instead of relying on translate centering — e.g. `style={{ top: "2.5vh", bottom: "2.5vh", maxHeight: "none", height: "auto", translate: "none", transform: "translateX(-50%)" }}` plus `flex flex-col` on the content and `flex-1 min-h-0 overflow-y-auto` on the scrollable middle (see the "Spärra period" dialog in `app/admin/page.tsx`). Important modifiers use the v4 **suffix** form (`flex!`), not the v3 prefix (`!flex`).