# Hybrid Networks Portal

A billing, usage-tracking, and customer-management platform for an ISP distributor reselling connectivity (Starlink, Fiber, VSAT) to end customers. Built with Next.js 16, MongoDB/Mongoose, and TypeScript.

## Tech stack

- **Framework:** Next.js 16 (App Router, Server Actions, Route Handlers)
- **Language:** TypeScript (strict)
- **Database:** MongoDB via Mongoose
- **Styling:** Tailwind CSS v4, dark theme
- **Auth:** Custom JWT sessions (`jose`) in httpOnly cookies — no third-party auth provider
- **Email:** Nodemailer (falls back to console logging when SMTP isn't configured)
- **CDR parsing:** `xlsx` (SheetJS) + `papaparse`
- **PDF invoices:** `@react-pdf/renderer`
- **Charts:** `recharts`

## Prerequisites

- Node.js 20+ (project was built/tested on Node 21)
- A running MongoDB instance (local or Atlas)

## Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables** — copy `.env.example` to `.env` and fill in the values:

   ```bash
   cp .env.example .env
   ```

   | Variable | Description |
   |---|---|
   | `MONGODB_URI` | MongoDB connection string, e.g. `mongodb://127.0.0.1:27017/hybrid-networks` |
   | `JWT_SECRET` | Long random string used to sign session tokens (`openssl rand -base64 48`) |
   | `NEXT_PUBLIC_APP_URL` | Public base URL of the app, e.g. `http://localhost:3000` — used in invite/reset/invoice links |
   | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | SMTP credentials for sending real email. **Leave blank in development** — emails are logged to the console instead of sent, including the invite/reset/invoice links, so you can click through flows without a mail server. |
   | `EMAIL_FROM` | From-address used on outgoing email |
   | `SLASH_API_KEY` (legacy name: `API_URL`) | The SLASH API key (`sk_...`), sent server-side only as `X-API-Key`. See `lib/starlink/`. |
   | `SLASH_API_BASE_URL` (legacy: `STARLINK_API_BASE_URL`) | Optional override of the SLASH API base URL (defaults to `https://slash-api.rudra.sh/api/v1`) |
   | `TERMINAL_ONLINE_THRESHOLD_MINUTES` | Telemetry age (minutes) under which a terminal counts as online. Default 15. |
   | `SLASH_WRITE_NOTIFY_EMAIL` | Recipient of the automatic notice for every SLASH WRITE. Default `service@stationsatcom.com`. |
   | `ENABLE_DEMO_TERMINALS` | `true` only for local demos — fabricated terminals, never shown to customers. |
   | `SKIP_BOOT_MIGRATIONS` | `true` to stop the server applying pending migrations at startup. |

   If you don't have MongoDB running locally, the quickest option is a local install via Homebrew (`brew install mongodb-community`) or Docker (`docker run -d -p 27017:27017 mongo:8`). A managed MongoDB Atlas free tier also works — just put its connection string in `MONGODB_URI`.

3. **Seed the database**

   ```bash
   npm run seed
   ```

   This clears and repopulates the database with:
   - 1 Super Admin, 1 Sub Admin
   - 3 service plans (Starlink, Fiber)
   - 5 sample customers (varied statuses: active, suspended, invited) with subscriptions and 6 months of usage history
   - 10 invoices in mixed statuses (draft/due/overdue/paid/cancelled)

   **The seed script prints login credentials to the console** — copy them from there. As a starting point:

   - Super Admin: `admin@hybridnetworks.com` / `HybridAdmin@123`
   - Sub Admin: `ayesha@hybridnetworks.com` / `HybridSub@123`
   - Sample active customers: password `Customer@123` for all (see console output for emails/IDs)

   One seeded customer (`ZZSP100`, card name `NI-APAC_SUPPORT`, ICCID `KITP00279271`) intentionally matches the real CDR sample file in `design-reference/Rated_CDRs-NI-APAC_SUPPORT.xlsx`, so uploading that file via **Admin → CDR Upload** immediately produces a matched, non-trivial result.

4. **Run the dev server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000). You'll land on `/login`; role-based redirects send admins to `/admin` and customers to `/portal`.

## Other scripts

```bash
npm run build       # production build
npm run start        # run the production build
npm run lint          # ESLint
npm run typecheck  # tsc --noEmit
npm run migrate    # apply pending data migrations (also runs automatically at server start)
npm test           # unit tests (allocation, CDR parsing, device status, validation) + invoice PDF rendering
```

`npm test` never connects to a database (it uses a dummy `MONGODB_URI`).

## Customers, accounts and portal users

- **Customer Profile** — a `User` with role `CUSTOMER` and no `customerProfile`
  link. Holds company details and is the primary portal login.
- **Customer Account** (`models/CustomerAccount.ts`) — a profile owns one or
  more. The account number **is** the Customer Code on CDR files. Vessels
  (Starlink vessel IDs), bills and CDR records belong to an account.
- **Portal users** — additional logins for the same company
  (`customerProfile` set), each with access to all or selected accounts.
  Invitations email a temporary password (valid 7 days); the first sign-in
  forces a password change.
- The customer portal shows one account at a time (account selector in the
  header when the user has several). Every customer page, action and export is
  scoped server-side through `lib/accounts/access.ts`.

## Vessels: plans, usage and billing

- **Plans** are assigned per vessel (Admin → Customer → Vessels & Plans).
  `Subscription` holds one ACTIVE row per `vesselId`; a plan change ends it and
  starts a new one (`lib/accounts/vesselPlans.ts`).
- **Usage** is one `UsageRecord` per vessel per month. SLASH snapshots go to
  `slashDataBytes` (priority + standard, without non-billable data), CDR and
  manual figures to `volume*`. Precedence for data: manual, CDR, SLASH. CDR rows
  carry no vessel id, so on an account with several vessels they stay on an
  account-level row (`vesselId: ""`). Account and customer totals are the sum of
  the vessels, or the account-level figure if that is larger; the two measure
  the same traffic and are never added together (`lib/usage/aggregate.ts`).
- **Bills** charge each vessel its plan fee plus data / voice overage, for one
  vessel or for the whole account on one itemized invoice
  (`lib/billing/vesselBilling.ts`, `lib/billing/calc.ts`). An amount typed by an
  admin applies only when "Bill a different amount" is ticked.
- There is no scheduler. Usage is refreshed from SLASH by the Create Bill
  preview, by "Update usage from Starlink", and in the background when an admin
  or customer opens the relevant pages.
- Migration `003-vessel-plans` moves an account's plan to its **first** vessel
  and logs the vessels that still need one.

## CDR allocation

Both CDR pipelines (Admin → CDR Upload for rated usage files, Admin → Billing →
CDR Import for retail pricing CSVs) allocate each record by **Customer Code →
Customer Account** and **Product Code → Product** (Admin → Billing → Product
Codes). Records that don't resolve — unknown account, unknown/inactive
product, record type that contradicts the product type, product not enabled
for the account, or (retail) no pricing rule — are stored as **Unallocated**,
listed in a downloadable Unallocated Report, raise an admin alert (bell +
email to Super Admins), and can be reprocessed or allocated manually. Nothing
is created automatically. Records already processed (same record id, or the
same content when the file has no id) are skipped as duplicates.

## Project structure

```
app/
  (auth)/         # login, set-password, forgot/reset password (public)
  admin/          # SUPER_ADMIN / SUB_ADMIN area
  portal/         # CUSTOMER area
  api/            # Route Handlers (CDR upload, PDF generation, unmatched CSV export)
components/
  ui/             # design-system primitives (Button, Card, Table, Modal, ...)
  admin/          # admin-only components
  portal/         # customer-portal components
  support/        # shared support-ticket thread UI
lib/
  auth/           # session/JWT, password hashing, invite tokens, the auth DAL
  actions/        # Server Actions (customers, plans, team, billing, CDR, support, profile)
  cdr/            # Rated-CDR parser, generic fallback parser, matcher, aggregator
  billing/        # invoice line-item calculation, PDF data assembly, overdue status sync
  dashboard/      # admin dashboard stats aggregation
  db/             # Mongoose connection singleton
  pdf/            # @react-pdf/renderer invoice document
  starlink/       # SLASH/Starlink API client (read data + WRITE passthrough), keyed by API_URL
  terminals/      # terminal data access — liveProvider.ts (Starlink-linked customers) + mockProvider.ts (everyone else)
  validations/    # zod schemas
models/           # Mongoose schemas
emails/           # HTML email templates
proxy.ts          # route protection (Next.js 16's replacement for middleware.ts)
scripts/seed.ts   # database seed script
```

## Notes on a few implementation decisions

- **Timezone**: the app runs on `Australia/Sydney` (AEST/AEDT, switching
  automatically) regardless of the server's or browser's zone. Use the helpers in
  `lib/utils/timezone.ts` and `lib/usage/period.ts` rather than `getMonth()` or
  `getDate()`. Exceptions kept in UTC: SLASH API dates, and the timestamps in
  imported CDR files (including the month they are billed to).
- **CDR aggregation** sums `Volume In/Out/Total Bundle` across all matched rows for a billing period, per the literal aggregation rule in the CDR spec. The real sample file's own grand-totals row doesn't total those particular columns (only the data-volume columns), which is worth knowing if you're reconciling numbers against a source export by eye.
- **Invoice status flow** is `DRAFT → DUE (on send) → OVERDUE (auto, once the due date passes) → PAID`. The `SENT` status exists in the schema for flexibility but the app moves straight to `DUE` on send, matching how the UI only ever surfaces Due/Overdue badges for outstanding bills.
- **"Revenue by Usage Type"** on the admin dashboard is derived from actual invoice line-item categories we track (plan subscriptions, data overage, voice overage) rather than a fixed Satellite/Mobile/National/International taxonomy the data model has no way to represent.
- Generic (non-Rated-CDR) file uploads use best-effort column-name matching rather than an interactive mapping wizard — sufficient to ingest a differently-shaped export, but without a save-as-template step.
