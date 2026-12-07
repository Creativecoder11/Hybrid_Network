# Production Deployment — Hostinger (Cloud/Business hosting, hPanel)

Target setup:
- **admin.yourdomain.com** — admin portal only
- **customer.yourdomain.com** — customer portal only
- **MongoDB Atlas** — managed database, same cluster used by both
- Both subdomains run the **same codebase**, as two separate Node.js
  applications in hPanel, told apart by one environment variable
  (`PORTAL_MODE`)

## Why two deployments, not one

Hostinger's hPanel Node.js app manager (built on Phusion Passenger) binds
**one running application to one domain/subdomain** — there's no reverse-proxy
config exposed to you on Cloud/Business hosting the way there would be on a
VPS with your own Nginx. So instead of one process serving two hostnames,
you run the identical app twice, and a small check in `proxy.ts`
(already added) makes each instance refuse the other portal's routes —
visiting `/portal/*` on the admin deployment (or `/admin/*` on the customer
one) redirects the browser to the correct subdomain instead of rendering.
Both instances read/write the same MongoDB Atlas database, so it's one
system from the data's point of view, just two front doors.

This also means: redeploying an update means repeating the deploy steps on
**both** applications (§6 covers this once you've done the initial setup).

---

## 1. Prerequisites

- [ ] Domain's DNS is managed through Hostinger (or you can add DNS records
      wherever it's actually hosted)
- [ ] Hostinger hPanel access for the hosting plan
- [ ] SSH access enabled for the plan (Business/Cloud hosting includes this —
      hPanel → Advanced → SSH Access)
- [ ] A MongoDB Atlas account (free tier is enough to start)

## 2. Set up MongoDB Atlas

1. Create a free cluster at [mongodb.com/cloud/atlas](https://www.mongodb.com/cloud/atlas).
2. **Database Access** → add a database user with a strong password (not
   your Atlas account password — a separate DB user/pass pair).
3. **Network Access** → add an IP allowlist entry. Since Hostinger hPanel
   apps generally don't have a fixed outbound IP you can pin down in
   advance, start with `0.0.0.0/0` (allow from anywhere) to get moving —
   Atlas still requires the correct username/password/TLS to connect, so
   this isn't the same as leaving the database open. Tighten later if
   Hostinger gives you a stable egress IP for the plan.
4. **Connect** → "Drivers" → copy the connection string. It looks like:
   ```
   mongodb+srv://<user>:<password>@cluster0.xxxxx.mongodb.net/hybrid-networks?retryWrites=true&w=majority
   ```
   Keep the database name (`hybrid-networks` above) — put your real one in.
5. From your own machine, sanity-check it connects before touching
   Hostinger at all:
   ```bash
   MONGODB_URI="mongodb+srv://..." node -e "require('dotenv').config(); const m=require('mongoose'); m.connect(process.env.MONGODB_URI).then(()=>{console.log('connected'); process.exit(0)}).catch(e=>{console.error(e); process.exit(1)})"
   ```

## 3. Point the subdomains at Hostinger

In hPanel → **Domains** (or **DNS Zone Editor** if the domain isn't
Hostinger-registered but you're using Hostinger to host it):

1. Add subdomain `admin` → creates `admin.yourdomain.com`
2. Add subdomain `customer` → creates `customer.yourdomain.com`

Hostinger usually auto-creates the DNS `A`/`CNAME` records when you add a
subdomain through the **Subdomains** screen (rather than the raw DNS Zone
Editor) and points it at your hosting automatically. If you added it
through raw DNS instead, point both at the same server:
- `A` record, host `admin`, value = your hosting's IP address
- `A` record, host `customer`, value = same IP address

DNS propagation can take a few minutes to a few hours.

## 4. Get the code onto the server

SSH in (hPanel → Advanced → SSH Access gives you the host/port/username):

```bash
ssh u123456789@yourserver.hostinger.com -p 65002
```

Clone (or `scp`/upload if this repo isn't in git yet) the code into **two**
separate directories — each hPanel Node.js application needs its own
Application Root:

```bash
git clone <your-repo-url> ~/domains/admin.yourdomain.com/hybrid-admin
git clone <your-repo-url> ~/domains/customer.yourdomain.com/hybrid-customer
```

(Exact base path depends on how Hostinger lays out your account — hPanel's
Node.js app creation screen shows you the Application Root it expects once
you create the app in §5, so it's fine to `git clone` there once you see it.)

**Don't** copy a `node_modules` folder from your Mac/Windows machine — some
packages compile native code per-OS. Always run `npm install` on the server
itself (done per-app in §5).

## 5. Create the two Node.js applications in hPanel

hPanel → **Advanced** → **Node.js** (label may read slightly differently
depending on your panel version) → **Create Application**.

**Admin application:**
| Field | Value |
|---|---|
| Node.js version | 20.x or latest LTS available |
| Application mode | Production |
| Application root | `domains/admin.yourdomain.com/hybrid-admin` (the folder from §4) |
| Application URL | `admin.yourdomain.com` |
| Application startup file | `server.js` |

**Customer application:** same, but root = the `hybrid-customer` folder and
Application URL = `customer.yourdomain.com`.

After creating each app, hPanel shows an **environment variables** section
(sometimes as a `.env` upload, sometimes as key/value fields) and an
**"Run NPM Install"** button. Add these for the **admin** app:

```
MONGODB_URI=<your Atlas connection string>
JWT_SECRET=<a long random string — same value on both apps>
NEXT_PUBLIC_APP_URL=https://admin.yourdomain.com
PORTAL_MODE=admin
ADMIN_PORTAL_URL=https://admin.yourdomain.com
CUSTOMER_PORTAL_URL=https://customer.yourdomain.com
NODE_ENV=production
SLASH_API_KEY=<the real SLASH API key>
SMTP_HOST=... SMTP_PORT=... SMTP_USER=... SMTP_PASS=... EMAIL_FROM=...
```

And for the **customer** app — identical except:
```
NEXT_PUBLIC_APP_URL=https://customer.yourdomain.com
PORTAL_MODE=customer
```

`JWT_SECRET` **must be the exact same value on both** — it's what makes a
session token verifiable; it does not need to be the same cookie (each
subdomain gets its own cookie automatically, browsers never share cookies
across subdomains here). Generate one with:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Don't set `PORT` yourself — hPanel assigns it and injects it into the
app's environment; `server.js` already reads `process.env.PORT`.

**Admin "Preview Portal" across the two subdomains.** An admin can open a
customer's portal read-only from the customer's admin page. Because the two
apps can't share a cookie, the admin app sends the browser to
`https://customer.yourdomain.com/api/auth/impersonate?token=…` with a signed
token that is valid for 60 seconds and can be used once; "Exit Preview" sends
it back to `https://admin.yourdomain.com/api/auth/impersonate/exit?token=…`
the same way. This needs nothing extra beyond the settings above: both apps
must have the same `JWT_SECRET`, the same `MONGODB_URI` (used tokens are
recorded in the activity log), `PORTAL_MODE` set, and both
`ADMIN_PORTAL_URL` and `CUSTOMER_PORTAL_URL` filled in. On a single domain
or `localhost`, the preview simply swaps the session cookie and no token is
involved. Previews end automatically after 2 hours. See
`lib/auth/impersonation.ts`.

## 6. Build and start each app

SSH into each application's shell (hPanel gives you a per-app "Enter
virtual environment" shortcut, or `cd` there manually with the Node
version hPanel selected loaded — hPanel's app page shows the exact command):

```bash
cd ~/domains/admin.yourdomain.com/hybrid-admin
npm install
npm run build
```

Repeat for the customer app's directory. Then, back in hPanel's Node.js
app screen for each app, click **Restart**. Hostinger's Node.js app runner
(Passenger) is what actually executes `server.js` after that — you don't
run `node server.js` yourself.

The build does not need any of the environment variables. Every page is
rendered at request time (`export const dynamic = "force-dynamic"` in
`app/layout.tsx`), so `PORTAL_MODE`, the portal URLs and `MONGODB_URI` are
all read from hPanel's environment when a request arrives, not baked in at
build time. Nothing has to be `export`ed in the shell before `npm run build`.

## 7. SSL

hPanel → **Security** → **SSL** → issue a free Let's Encrypt certificate for
each subdomain individually (`admin.yourdomain.com` and
`customer.yourdomain.com`) — they're separate hostnames and need their own
certificates (or one certificate covering both as SANs, if hPanel offers
that option). Enable "Force HTTPS" for both once issued.

This matters beyond just the padlock icon: the session cookie is set with
`secure: true` in production (`lib/auth/session.ts`), so **login will
silently fail over plain HTTP** in production — SSL isn't optional here.

## 8. Verify

- [ ] `https://admin.yourdomain.com` redirects to `/login`, and a super
      admin can log in and land on the admin dashboard
- [ ] `https://customer.yourdomain.com` redirects to `/login`, and a
      customer can log in and land on their overview
- [ ] Visiting `https://admin.yourdomain.com/portal/devices` while logged
      out redirects to `https://customer.yourdomain.com/portal/devices`
- [ ] Visiting `https://customer.yourdomain.com/admin` redirects to
      `https://admin.yourdomain.com/admin`
- [ ] A customer logging in on the admin subdomain by mistake ends up back
      on the customer subdomain, not stuck
- [ ] `/api/admin/reports/export?...` and `/api/portal/reports/export?...`
      both download real files

## 9. Deploying an update later

Per application (repeat for both):
```bash
cd ~/domains/<subdomain>/hybrid-<admin|customer>
git pull
npm install    # only needed if package.json changed
npm run build
```
Then **Restart** that app in hPanel's Node.js screen, and if Hostinger's CDN
is enabled for the subdomain, purge it (hPanel → Websites → the site →
Performance → CDN → **Purge cache**) so no edge keeps a copy of the previous
build's pages.

## 10. Common issues

- **"Application failed to start"** in hPanel — check the app's log viewer
  (same Node.js screen usually has a "Logs" or "Errors" tab). Most common
  cause: a missing required env var (`MONGODB_URI` or `JWT_SECRET`), or
  `npm run build` was never run so `.next/` doesn't exist yet.
- **Login redirects loop or fails silently** — almost always the SSL/
  `secure` cookie issue from §7, or `JWT_SECRET` differing between the two
  apps after a manual edit.
- **"Preview Portal" lands back on the admin Customers list instead of the
  customer portal** — the customer app rejected the handoff token: check that
  `JWT_SECRET` and `MONGODB_URI` match on both apps, that the customer app has
  `PORTAL_MODE=customer`, and that the two servers' clocks are correct (the
  token is only valid for 60 seconds).
- **Images look soft / a build warning mentions `sharp`** — optional, but
  `npm install sharp` on each app improves `next/image` output quality in
  a self-hosted (non-Vercel) deployment. Not required to function.
- **One app's changes don't show up** — you built/restarted the wrong
  app's directory. Each subdomain is a fully separate `git clone` /
  `node_modules` / `.next` — there's no shared state between them except
  the database.
- **"Something went wrong" on `/login` right after a deploy**, and the
  browser console shows `ChunkLoadError: Failed to load chunk
  /_next/static/chunks/….js` — a cache in front of the app (Hostinger's
  CDN) is still serving the previous build's HTML, which references JS
  chunks the new build no longer contains. Purge the CDN cache (§9) and
  Restart the app. Pages are served with `no-store` now, so this only
  happens for copies cached before that change was deployed.

## Data migrations (multi-account release)

The multi-account release adds Customer Accounts. Existing data is migrated
automatically the first time either deployment starts (`instrumentation.ts`):

1. `001-customer-accounts` — creates a Customer Account from each customer's
   existing Customer Code (and moves its Starlink vessel / ICCID links onto
   it). Customers that had devices but no Customer Code get an account
   numbered with their portal Customer ID — rename those in Admin → Customers
   → Accounts.
2. `002-account-backfill` — links existing invoices, subscriptions, usage and
   CDR records to that account, and replaces the old one-usage-row-per-month
   index (index only, no data removed).

Both are idempotent, recorded in the `migrations` collection, and safe when
both deployments start at the same time. To run them manually instead, set
`SKIP_BOOT_MIGRATIONS=true` and run `npm run migrate` from the app directory.
**Take an Atlas backup/snapshot before deploying this release.**


## Data usage notices (25% / 50% / 75% / 100%)

Customers are emailed automatically when an account's data usage for the
current billing cycle reaches 25%, 50%, 75% and 100% of its monthly allowance, using
the same SMTP settings as invoices (`SMTP_*`, `EMAIL_FROM`). No extra
configuration is needed.

- **Who gets it:** the Customer Profile's email, for each **Active** account
  whose profile isn't suspended. Accounts with no allowance (unlimited plans)
  never get notices.
- **Usage source:** the same figure as the portal Overview: live SLASH usage
  vs the Starlink plan's allocated data for accounts with service lines, or
  this month's CDR usage vs the Hybrid Networks plans' data allowance
  otherwise.
- **Once per cycle:** each notice is sent at most once per account per
  billing cycle, even though both apps run the check against the same
  database. If usage jumps past several levels between checks, only the
  highest is sent (e.g. 60% → 120% sends only the 100% "allowance used"
  notice). Nothing further is sent after the 100% notice in that cycle.
- **When it runs:** 90 seconds after each app starts, then every 30 minutes,
  plus a catch-up when the admin dashboard is opened (for apps Passenger
  had put to sleep).
- **Audit:** each send (or failed send, retried up to 3 times) appears in
  the customer's Activity tab in the admin portal and in the `usagealerts`
  collection.
- **On first deploy:** customers already past a level get that one notice
  (e.g. an account at 60% gets the 50% notice) shortly after start-up.

To turn the feature off, set `DISABLE_USAGE_ALERTS=true` on **both** apps.
