# Foodtruck — VPS deploy runbook (migrated off Frej's Vercel)

Self-hosted on the `glsfbg` VPS in Docker behind Caddy, like the rest of the
fleet. Replaces the old Vercel deploy (`foodtruck-zeta.vercel.app`).

- **Public URL:** https://foodtruck.businessfalkenberg.se
- **Container:** `foodtruck` — host `127.0.0.1:3009` → container `:3000`
- **Backend (C2):** login through konto (Caddy `konto_skydd_<env> foodtruck <port>`), data through
  data-api (konto mode, database `foodtruck`). Before C2: Directus. **Prod runs the Directus
  version until C2's switch (January 2027).** C2 code goes to staging first (S5), never
  straight to prod. The order of the switch is in konto `specs/c2-foodtruck.md` (P-steps).
- **Repo / branch deployed:** `cryptonicsurfer/foodtruck` → `main`

## Status as of this prep

- ✅ DNS: `foodtruck.businessfalkenberg.se` → A `46.246.38.24` (old Vercel CNAME
  gone — public resolvers return only the A record).
- ✅ `/booking` crash fixed (null time-slot guard), build verified.
- ✅ Dockerfile + docker-compose.yml validated locally (image builds, `/` and
  `/booking` both return 200).
- ⏳ Needs Paul (sudo): add the Caddy block + reload Caddy, and run the container
  on the VPS.

---

## Step 1 — get the code onto the VPS

```bash
ssh -A glsfbg          # -A = agent forwarding, needed for git clone over SSH
cd ~
git clone git@github.com:cryptonicsurfer/foodtruck.git
cd foodtruck
```

(If it's already cloned: `cd ~/foodtruck && git checkout main && git pull`.)

## Step 2 — create the `.env` on the VPS

`.env` is gitignored, so it does NOT arrive via git. Create it by hand:

Names are in `.env.example` (C2). Values never in git or in chat:

- `APP_URL`, `NEXT_PUBLIC_APP_URL` (build-args)
- `KONTO_APPNYCKEL` (64 hex, from konto's app registration), `DATA_API_URL`,
  `DATA_API_APPNYCKEL` (`da_foodtruck.…`, from data-api's key list)
- `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_EHLO`
  (the same `send@` mailbox as konto)
- `FOODTRUCK_MEJL_TILLATNA`: **staging only, and required there**. The app refuses to
  start with it set when `APP_URL` is prod, and without it when `APP_URL` is not prod.
- `LLM_*`, `MISTRAL_API_KEY`, `ASSISTANT_ENABLED`, `PUBLIC_SCHEDULE_ENABLED`

Gone with C2 (remove from an old `.env`): `DIRECTUS_URL`, `NEXT_PUBLIC_DIRECTUS_URL`,
`ASSISTANT_DIRECTUS_TOKEN`, `PUBLIC_SCHEDULE_TOKEN`.

**Network:** `docker-compose.yml` joins the external network `foodtruck-data`, where data-api
answers (`DATA_API_URL`). The network is created by data-api's prod compose (bf-data-api
`specs/b3-prod.md`) and **must exist before P4**, or `docker compose up` fails. At start the
app calls `DATA_API_URL/server/ping` and logs the result (a `LARM:` line if it can't reach
data-api); it does not stop the start.

**Mail allowlist:** outside prod (`APP_URL` is not prod's host) the app refuses to start
without a non-empty `FOODTRUCK_MEJL_TILLATNA`. In prod it refuses to start with one. `instrumentation.ts` stops the start
(exit 1, names only) if `KONTO_APPNYCKEL`, `DATA_API_APPNYCKEL` or `DATA_API_URL` is
missing or malformed.

🗺️ **Maps need no key.** Since 2026-10-26 (#10) the map is MapLibre GL with
OpenFreeMap tiles (`tiles.openfreemap.org`) — no API key, no billing. The old
`NEXT_PUBLIC_GOOGLE_MAPS_*` variables are unused; delete them if an old `.env`
still has them.

## Step 3 — build & run the container

> `.env` is excluded by `.dockerignore` and never baked into the image (2026-10-24).
> `APP_URL` and `NEXT_PUBLIC_APP_URL` are the only build-args (compose substitutes them
> from `.env`). They are inlined at build time via `next.config.ts` `env:`, so changing
> one needs a rebuild. Everything else is read at runtime from `env_file`. After a rebuild,
> remove the previous image (`docker image ls foodtruck-foodtruck` →
> `docker image rm <old id>`) and run `docker builder prune -f`.

```bash
cd ~/foodtruck
docker compose up -d --build
docker compose logs -f      # watch for "✓ Ready", Ctrl-C to stop watching
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3009/idag   # 200 (404 if PUBLIC_SCHEDULE_ENABLED is off)
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3009/       # 401: no konto signature
```

## Step 4 — Caddy block

> **C2:** the block lives in bf-ops `ops/caddy/Caddyfile` (deployed with
> `bash ops/caddy/deploy.sh`, no sudo): `konto_skydd_<env> foodtruck <port>` with the
> public paths (`/idag`, `/_next/static/*`, favicon/icons/robots/manifest),
> `/assets/*` → data-api and `/_konto/*` → konto. The block below is the pre-C2 one.

Add this to `/etc/caddy/Caddyfile` (e.g. near the other businessfalkenberg apps):

```caddy
# Foodtruck booking app
foodtruck.businessfalkenberg.se {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}
	reverse_proxy localhost:3009
}
```

> Note: we deliberately do **not** `import security_headers` here. That shared
> snippet's CSP (`connect-src 'self' wss://chat…`) would block the map tiles
> from `tiles.openfreemap.org`. If a CSP is ever added, allow that host in
> `connect-src` and `img-src` (the MapLibre worker is same-origin).

Validate and reload:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -f      # watch the Let's Encrypt cert get issued
```

DNS already points at the VPS, so Caddy issues the TLS cert on the first request.

## Step 5 — verify

```bash
curl -sI https://foodtruck.businessfalkenberg.se/ | head -5   # 200 + valid TLS
```

Open https://foodtruck.businessfalkenberg.se/booking in a browser, log in (konto: SSO for
Heads of Foodtruck, a mail code for foodtruckers), and confirm the booking grid renders
(no client-side exception) and the map loads. A booking sends a confirmation mail; a
failure gives a `LARM: foodtruck bokningsmejl: …` line in `docker logs foodtruck`.

---

## Future deploys

```bash
ssh -A glsfbg
cd ~/foodtruck
git pull
docker compose up -d --build
```

## Notes / follow-ups

- **Frej's Vercel deploy** (`foodtruck-zeta.vercel.app`) is now orphaned — no DNS
  points to it. It can keep running harmlessly; ask Frej to delete it when
  convenient. It has **no DB write power on its own** (pre-C2 it wrote through
  per-user Directus logins; after C2 the app writes through data-api with its app key).
- **Port 3009** was free on the VPS (3008 = bidrag-screener, 3010 = miljo-halsa).
- **Mail caps** (20 per user and day, 200 per day for the app) are counted in memory and
  reset on restart.
- Internal container port stays 3000 to match the rest of the fleet; host maps
  3009→3000.
