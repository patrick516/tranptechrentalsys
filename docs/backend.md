# Backend (Express API)

Single Express app, CommonJS, mounted at `/api/v1` by `src/app.js`. Every route is
`router.use(requireAuth)`-protected unless it is explicitly public (login, refresh,
webhook verify, health).

## 1. Request lifecycle

```
request
  → security headers / CORS allowlist          (src/app.js)
  → cookieParser
  → sanitizeRequest                           (strips $ and . keys — NoSQL injection)
  → /api/v1 router                            (src/routes/index.js)
      → requireAuth (JWT) → requireRoles(...) → validate(zod schema) → controller
      → service (business rules) → Mongoose model
  → notFoundHandler → errorHandler            (src/middleware/errors.js)
```

Conventions:

- **Validation** is zod through `validate({ body, query, params })`
  (`src/middleware/validate.js`). No express-validator anywhere.
- **Errors** are thrown as `AppError(message, statusCode, code)` and rendered by
  `src/middleware/errors.js` as
  `{ error: { code, message, details? } }` with the correct HTTP status.
- **Handlers** are wrapped in `asyncHandler` so rejected promises reach the error
  middleware.
- **Responses** are `{ data: ... }` (and `{ data: ..., meta: ... }` for lists) via
  `src/utils/response.js`.
- **Audit**: anything that changes money or state writes an `AuditLog` entry through
  `src/utils/audit.js`.

## 2. Authentication and roles

| Piece | Where | Notes |
| --- | --- | --- |
| Access token | `POST /auth/login` | JWT, kept **in memory** by the portal (`setAccessToken`), sent as `Authorization: Bearer` |
| Refresh token | `POST /auth/refresh` | httpOnly cookie, rotated on every refresh |
| Session | `GET /auth/me` | used by `AuthContext` on load |
| Logout | `POST /auth/logout` | clears the cookie and the token |
| Password | `POST /auth/change-password` | |
| First-run check | `GET /auth/setup` (public) | `{ needsSetup: true }` while **no users exist** |
| First-run register | `POST /auth/register` (public, rate-limited) | creates the one and only self-registered account, as `ADMIN`, and signs it in |

### First-run setup

The portal may be installed on an empty database. In that case:

1. `GET /auth/setup` reports `needsSetup: true`.
2. The portal shows `/register` instead of `/login` (every other URL redirects there).
3. `POST /auth/register` creates the account with `role: ADMIN`, issues tokens and
   writes the `FIRST_ADMIN_REGISTERED` audit entry.
4. From then on `GET /auth/setup` returns `false` and `POST /auth/register` answers
   `409 SETUP_COMPLETE` — forever. Every other account is created by an
   administrator with `POST /users`.

The check runs inside an in-process lock (`withSetupLock`) so two simultaneous
first registrations cannot both succeed, and the email unique index backstops it.

`requireAuth` (`src/middleware/auth.js`) verifies the access token and puts `req.user`
in play. `requireRoles("ADMIN", ...)` (`src/middleware/roles.js`) restricts by role:
`ADMIN` > `STAFF` > `VIEWER`.

Users are created with `POST /users` and enabled/disabled with `PATCH /users/:id/status`
(ADMIN only). `node src/seed.js` is a development-only seeder (it creates an admin
from `ADMIN_SEED_EMAIL` plus sample data) — on a real install just use
`POST /auth/register` instead.

## 3. Models

| Model | Holds |
| --- | --- |
| `User` | staff accounts, role, status |
| `RefreshToken` | hashed refresh tokens, expiry, revocation |
| `Customer` | code, name, area, type, contacts (`whatsappOptIn`, `whatsappOptInAt`), status |
| `Booking` | code, dates, qty, `qtyOut`, status, rate snapshot, delivery/return detail |
| `LedgerEntry` | every money movement: `HIRE`, `LATE_FEE`, `DAMAGE_FEE`, `LOSS_FEE`, `DEPOSIT`, `ADJUSTMENT` |
| `Payment` | money received: amount, method, reference, `CONFIRMED`/`VOID` |
| `DamageAssessment` | one per booking: damage rows (kind `BROKEN`/`CRACKED`/`LOST`, qty, unit price, settlement `PAYS_REPAIR`/`PAYS_REPLACE`/`REPLACES`/`WAIVED`, legacy `PAYS` still valid) + edit history; every paying row is mirrored into the ledger under `DAMAGE:<assessment>:<item>` |
| `StockMovement` | `PURCHASE`, `FOUND`, `REPAIRED`, `LOST`, `DAMAGED`, `WRITE_OFF` |
| `Promise` | customer commitments: `PAYMENT`/`RETURN`, `PENDING`/`KEPT`/`BROKEN`/`CANCELLED` |
| `Message` | outbound WhatsApp/SMS: template, body, status, retries |
| `Document` | a stored file: folder path, kind, Cloudinary public id or local path |
| `Interaction` | call/WhatsApp/visit log per customer |
| `Settings` | rate per chair per day, late fee, grace days, damage defaults (`brokenChairPriceDefault`, `repairCostPerChairDefault`), SMS cap/mode, phone prefixes, payment details |
| `JobRun` | one row per daily job run — the idempotency guard |
| `AuditLog` | who did what, when |

All dates that customers see are business dates (`YYYY-MM-DD`, `Africa/Blantyre`).

## 4. Route map

Base: `/api/v1`

| Group | Endpoints |
| --- | --- |
| `auth` | `GET /setup`, `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`, `POST /change-password` |
| `users` | `GET /`, `POST /`, `PATCH /:id/status` |
| `customers` | `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `POST /:id/status`, `POST /:id/contacts`, `PATCH /:id/contacts/:contactId`, `DELETE /:id/contacts/:contactId`, `DELETE /:id` (ADMIN, archive) |
| `bookings` | `GET /`, `POST /`, `GET /:id`, `GET /:id/damage` (assessment rows + price defaults), `PUT /:id/damage` (replace rows — ledger mirrors them), `POST /:id/pickup`, `POST /:id/return`, `POST /:id/extend`, `POST /:id/cancel` |
| `payments` | `GET /`, `POST /` (also generates the invoice PDF — returns `{ data, invoice, invoiceError }`), `POST /:id/void` |
| `invoices` | `GET /amount-due/:customerId` (summary incl. damage rows + payments received + prefilled texts), `GET /amount-due/:customerId/pdf` (statement PDF), `POST /amount-due/:customerId/share` (ADMIN/STAFF), `POST /amount-due/:customerId/email`, `POST /:documentId/share` — send an invoice PDF on WhatsApp (ADMIN/STAFF); always 200 with `delivered`, `reason`, `phone`, `waLink`, `message`/`emailSubject`/`emailBody`/`emailLink`/`emailTo` fallback |
| `ledger` | `GET /`, `POST /adjustments`, `POST /:id/void` |
| `promises` | `GET /`, `POST /`, `PATCH /:id/status` |
| `interactions` | `GET /`, `POST /` |
| `stock` | `GET /availability`, `GET /movements`, `POST /movements` |
| `messages` | `GET /` (filters incl. `status=FAILED`), `POST /` |
| `dashboard` | `GET /summary` |
| `reports` | `GET /dashboard`, `GET /debtors`, `POST /run-daily-job`, `GET /trends`, `GET /summary`, `GET /ageing`, `GET /collections`, `GET /utilisation`, `GET /export`, `GET /export/pdf` |
| `files` | `GET /tree`, `GET /`, `POST /upload`, `GET /:id/content`, `POST /` (register a document record for a file stored elsewhere) |
| `documents` | `GET /`, `POST /` (legacy upload path) |
| `exports` | `GET /customer/:customerId/statement` |
| `settings` | `GET /`, `PUT /` |
| `audit` | `GET /` (ADMIN) |
| `webhooks` | `GET /whatsapp` (verify), `POST /whatsapp` (status/callback), `POST /textbee` (signed delivery status + inbound SMS) |
| `search` | `GET /?q=` — one query fanned out across customers, bookings, payments, ledger, stock and promises; min 2 chars, grouped hits with routes (ADMIN/STAFF/VIEWER) |
| `health` | `GET /health` |

## 5. Services

```
src/services/
├── auth.service.js        login, refresh rotation, password change
├── customers.service.js   CRUD + contacts (add/update/remove) + archive
├── bookings.service.js    create, pickup, return, extend, cancel
├── payments.js            record + void payments (POST / generates the invoice)
├── invoices.js            invoice numbering + createInvoiceForPayment orchestration
├── ledger.js              post entries, void, adjustments
├── ledger.calc.js         pure maths: daily hire, late fee, balance, job evaluation
├── promises.js            create + status transitions
├── stock.js               availability over a date range, movements
├── dashboard.service.js   KPI summary for the dashboard
├── reports.service.js     report payloads (used by the older endpoints)
├── reportStats.js         trends, ageing, collections, utilisation, CSV builders
├── search.service.js      global search: query builders + formatted groups per collection
├── exports/               statement content, PDF, DOCX, filing into the tree;
│                          invoicePdf.js renders the payment invoice (logo + signature)
├── files/                 folders.js, storage.js, cloudinary.js, documents.js
├── messaging/             queue.js, router.js, optin.js
├── sms/                   textbee.js, network.js (Airtel/TNM routing), templates.js
└── whatsapp/              templateCatalog.js, templates.js, client.js, webhook.js, link.js
```

`ledger.calc.js` is deliberately **pure** — it takes entries, payments and settings and
returns the numbers. That is what the tests exercise.

## 6. Money and the ledger

- The ledger is the source of truth for balances. Payments are receipts *against* it.
- `calcBalance(customerId)` = sum of ledger amounts − sum of confirmed payments.
- Entry types: `HIRE` (daily charge), `LATE_FEE`, `DAMAGE_FEE`, `LOSS_FEE`, `DEPOSIT`,
  `ADJUSTMENT` (negative = waiver).
- Every system-generated entry carries an `idempotencyKey`
  (e.g. `HIRE:bookingId:2026-11-21` with a unique sparse index) so a job re-run cannot
  double-charge (spec G-11). Damage rows use `DAMAGE:<assessmentId>:<itemId>` —
  editing a row updates that entry in place, deleting the row voids it.
- Voiding keeps the row (`voidedAt`, `voidReason`, `voidedBy`) — history is never
  deleted.

## 7. Jobs

| Job | File | What it does |
| --- | --- | --- |
| Daily ledger | `src/jobs/dailyLedgerJob.js` | For every `OUT` booking: posts the day's `HIRE` and any past-due `LATE_FEE`, guarded by `JobRun` + `idempotencyKey`. Runs on the scheduler at 00:05, or manually with `POST /reports/run-daily-job` (`JOBS_SECRET`). |
| Message sender | `src/jobs/sender.js` | Runs **every minute**: picks due `QUEUED` messages, applies quiet hours (19:00–07:00), the daily cap and the one-automatic-message-per-contact rule, then sends — TextBee for SMS (device chosen by network, the other SIM after the second failure), Cloud API for WhatsApp. Retries at 5 min, 30 min, 2 h, 6 h and then marks the message `FAILED`. |

Both jobs are scheduled by `src/scheduler.js` (node-cron, timezone `TZ`) which is
started from `server.js` and never from tests.

Timezone: everything is computed against `toBusinessDate()` (Africa/Blantyre), never the
server's local midnight.

## 8. Messaging

```
POST /messages  →  Message row (QUEUED, direction OUT) + opt-in checks
      │
      ├─ WhatsApp + WHATSAPP_MODE=auto + configured  →  sent inline (immediate)
      │     failure → stays QUEUED, nextRetryAt = now + 5 min
      │
      └─ SMS (and WhatsApp leftovers) → jobs/sender.js, every minute
            quiet hours / daily cap / per-contact cap → wait (still QUEUED)
            → status SENDING → sms/textbee.js  (device by network, x-api-key)
            → SENT + providerMessageId = smsBatchId
            failure → attempts++, nextRetryAt 5m/30m/2h/6h, other SIM after 2nd failure
                    → FAILED after the last attempt (shows in Today for manual action)

TextBee webhook  POST /webhooks/textbee
      X-Textbee-Signature: t=<unix>,v1=HMAC-SHA256("<t>.<raw body>")  (5 min window)
      MESSAGE_SENT/DELIVERED/FAILED → update the message (never backwards)
      MESSAGE_RECEIVED              → stored as direction IN, matched to a customer
```

- **WhatsApp opt-in** (`customer.whatsappOptIn`) is enforced on `POST /messages`.
- **Templates** live in `whatsapp/templateCatalog.js` (booking confirmation, payment
  receipt, chairs delivered, return due reminder, payment reminder, overdue notice,
  promise reminder) rendered by `whatsapp/templates.js`.
- `WHATSAPP_MODE=auto` sends through the Cloud API; `link`/`off` only record the
  message. Placeholder credentials count as "not configured", so nothing is attempted
  until real keys are in `.env`.
- **Inbound WhatsApp**: `GET /webhooks/whatsapp` is the Meta verify handshake
  (echoes the challenge as `text/plain`, 403 on a wrong or missing token), `POST
  /webhooks/whatsapp` validates the `WHATSAPP_APP_SECRET` signature (401 without
  a valid `X-Hub-Signature-256`), answers `200` immediately and applies the
  payload asynchronously: delivery statuses move the outbound row, inbound
  messages are stored once — deduped on Meta's message id via the unique
  partial `webhookIdempotencyKey` index, matched to a customer by phone — and
  answered with a short auto-reply while the Cloud API is configured. Text,
  button, interactive button/list replies, image captions, documents,
  locations, audio/video/stickers, reactions and unknown types are all parsed
  without crashing (media without a caption is stored as `[image]` etc.).
- **SMS** goes through TextBee (`POST https://api.textbee.dev/api/v1/gateway/send-sms`,
  header `x-api-key`). `SMS_MODE=live|log` (log records without sending), daily cap from
  `Settings.smsDailyCap`, network routing by `Settings.phonePrefixes` (`+26599…`
  Airtel, `+26588…` TNM) → `TEXTBEE_DEVICE_AIRTEL` / `TEXTBEE_DEVICE_TNM`.
- **Quiet hours**: no real SMS between 19:00 and 07:00 Africa/Blantyre
  (`SMS_QUIET_START`/`SMS_QUIET_END`); queued messages simply wait.
- **Deduping**: every webhook delivery carries an `idempotencyKey`, stored on the
  message under a unique partial index, so a TextBee retry is processed once.
  Inbound WhatsApp messages use Meta's `wamid…` message id as that same key —
  a redelivered webhook neither stores a second row nor sends a second
  auto-reply.

## 9. Files and Cloudinary

Files are **never** sent straight from a bucket to the browser. Everything goes through
the API:

```
POST /files/upload        multer in memory → files/storage.js
    → Cloudinary (CLOUDINARY_* set)  upload_stream, folder from files/folders.js
    → or local disk (backend/storage) when Cloudinary is not configured
    → Document row (folderPath, kind, publicId/path, size, mimetype)

GET  /files/tree          the folder tree, built from Document rows
GET  /files?folder=…&kind=…      list inside one folder
GET  /files/:id/content   streams the file inline (Content-Disposition: inline,
                          Cache-Control: private no-store, X-Content-Type-Options: nosniff)
POST /files               registers a document record for a file that already
                          exists somewhere else (metadata-only path)
```

Folder layout (`files/folders.js`, spec 9.3):
`customers/<CODE>/<year>/<YYYY-MM>/<kind>` for customer files, and
`exports/<year>/<YYYY-MM>/<kind>` for everything else, where `kind` is one of
`NATIONAL_ID`, `CONTRACT`, `PAYMENT_PROOF`, `REPORT_EXPORT`, `OTHER`, plus the
document groups `INVOICE`, `AGREEMENT`, `LETTER`.
Three kinds get their own **named group folder directly under the customer**
instead of the year/month/kind layout: `invoices`, `agreements` and `letters`,
with `YYYY-MM` months inside — `customers/<CODE>/invoices/<YYYY-MM>` etc.
(`customerFolderPath()` / `groupForKind()` decide; the tree, the `?path=` list
filter and the upload derivation all use the same helper, so what the tree shows
is where the file lives.)
`sanitizeFolder()` strips spaces, dots and path tricks, so nothing can escape the tree.

## 10. Invoices

Every confirmed payment immediately produces a PDF invoice — no manual step.

**Generation** (`services/invoices.js` + `services/exports/invoicePdf.js`):
`POST /payments` calls `createInvoiceForPayment()` inside a try/catch after the
payment is stored — a PDF failure never loses the payment, it comes back as
`invoiceError` next to `data`. The flow:

1. **Number** — `nextInvoiceNumber()` takes the next value from
   `Settings.invoiceSeq` with an atomic `$inc` (`INV-0001`, `INV-0002`, …;
   timestamp fallback if settings are missing).
2. **Render** — `generateInvoicePdfBuffer()` (pdfkit, A4, single page): logo
   loaded from `src/images/TranptechChairsLogo.png` (the hosted copy on the
   portal is a fallback), the signature from `src/images/signature.png`, header, a
   **BOOKING & RENTAL** block (code, rental period `start – end` using
   inclusive business days, chairs, rate, venue, status, pickup/returned),
   BILL TO / PAYMENT DETAILS (invoice number, payment date, method,
   **reference**, payer, payer phone) / AMOUNT PAID + balance before and
   after + payment-methods line / signature block, footer inside the margins
   (anything past `maxY` would spawn an extra page).
3. **File** — uploaded through `files/storage.js` and stored as a Document with
   `kind: INVOICE` under `customers/<CODE>/invoices/<YYYY-MM>`
   (`customerFolderPath`), linked back via `paymentId`.
4. Response: `{ data: payment, invoice: { id, number, folder, title }, invoiceError }`.

**Sharing** (`POST /invoices/:documentId/share`, ADMIN/STAFF):
sends the stored PDF as a WhatsApp document to the number used for the payment.
Body: `{ phone?, force?, message? }` — an edited `message` is sent instead of
the default. Phone priority: explicit `phone` body → `payment.payerPhone` →
the customer's primary contact → first contact. `WHATSAPP_MODE` (`auto` sends,
`link` only returns a wa.me link, `off` disables) and the per-contact opt-out
gate apply. The endpoint **always answers 200** with `delivered`, `reason`
(`WHATSAPP_NOT_CONFIGURED`, `LINK_MODE`, `SEND_FAILED`, `WHATSAPP_OPT_OUT`, …),
`phone`, `waLink` (wa.me built from the final message), `alreadyShared`
(dedupe: a successful send to the same number is not repeated unless
`force: true`) and the prefilled texts `message`, `emailSubject`, `emailBody`,
`emailLink` (mailto), `emailTo` (customer email) so the portal can show,
edit and copy them. Send failures are reported, not thrown — the UI offers
copy-PDF + open-chat fallbacks. Successful sends update
`Document.sharedAt`/`sharedToPhone` and write an `INVOICE_SHARED` audit entry.
Texts come from `services/shareTexts.js#buildInvoiceShareTexts()`.

**Amount due** (statement of account, `services/amountDue.js`):
`GET /invoices/amount-due/:customerId` (ADMIN/STAFF/VIEWER) returns a snapshot
of what the customer owes **as of today** — `charges` (positive non-voided
ledger entries), `credits` (negative entries), `chargeLines` (every live
ledger line with id/type/date/amount plus a `managed` flag on damage-row
entries — the list the dialog's waive/void actions work on), `payments`
(confirmed) with a `paymentList` of the recent receipts, and `amountDue`
from the same `calcBalance()` maths the portal shows — plus `openBookings`
(RESERVED/OUT, max 8), `assessableBookings` (open + returned, for the damage
editor), `damageDefaults` (Settings prices), business/contact info and the
prefilled texts from `buildAmountDueShareTexts()`. It is deliberately
**not** called a quotation: the charges already exist and chairs may already
be out.

**Damage & repairs** (`services/damage.service.js`, model
`DamageAssessment`): staff record how many chairs are broken / cracked / lost
per booking, the repair cost or replacement price per row, and how each row
settles — `PAYS_REPAIR` (client pays the repair), `PAYS_REPLACE` (client pays
the replacement), `REPLACES` (client brings chairs — never charged) or
`WAIVED` (we absorb it). Rows are edited from the Amount-due dialog or
seeded automatically by `POST /bookings/:id/return` (unreturned → `BROKEN` ×
the `brokenChairPriceDefault`, damaged → `CRACKED` ×
`repairCostPerChairDefault`). Saving through `PUT /bookings/:id/damage`
mirrors every paying row into the ledger under
`DAMAGE:<assessmentId>:<itemId>` (edit updates the entry, delete or free
settlement voids it), so the statement total, the payments-page balance and
the PDF all recalculate at once — no double entry anywhere. Legacy `PAYS`
rows are resolved on read: cracked → repair, broken/lost → replacement.

**Fixing the bill**: `POST /ledger/adjustments` with a negative amount
waives a charge (the charge stays visible, a matching credit cancels it) and
`POST /ledger/:id/void` (ADMIN) removes a charge that should never have been
posted — both are exposed in the Amount-due dialog's charge list, and
`POST /payments` records a partial payment from the same dialog.

`GET …/pdf` renders `services/exports/amountDuePdf.js` (single A4: header,
customer, open bookings, breakdown, **DAMAGE & REPAIRS** rows, **PAYMENTS
RECEIVED**, WITHOUT DAMAGE & REPAIRS + TOTAL DUE, settle note, footer).
`POST …/share` (ADMIN/STAFF, body `{ phone?, message? }`) sends that PDF on
WhatsApp with the same always-200 payload/gates as invoice sharing, writes an
`AMOUNT_DUE_SHARED` audit entry on success, and has **no dedupe** (staff may
re-send a statement at any time). `POST …/email` attaches the same PDF.

## 11. Reports

`src/services/reportStats.js` does the maths; `src/routes/reports.js` exposes it.

| Endpoint | Returns |
| --- | --- |
| `GET /reports/trends?from&to&metrics=` | daily series: bookings, revenue, chairs, utilisation |
| `GET /reports/summary?from&to` | totals for the range, plus an `agreed` block: charges, payments and outstanding for member-pricing (flat-price) customers and up to 10 recent agreed bookings — the "agreed deals" money read on the Dashboard |
| `GET /reports/ageing?asOf&buckets=` | debtor buckets (0-7, 8-14, 15-30, 31+) |
| `GET /reports/collections?from&to` | expected vs collected per day |
| `GET /reports/utilisation?from&to` | chairs out ÷ chairs owned |
| `GET /reports/export?report=…&from&to` | CSV (`text/csv`, `Content-Disposition: attachment`) |
| `GET /reports/export/pdf?from&to` | detailed period report as PDF (`application/pdf`, `TranpTech_Report_<from>_<to>.pdf`, roles ADMIN/VIEWER) |

CSV builders: `buildCsv()` + `CSV_REPORTS` (summary, debtors, ageing, collections,
utilisation, bookings, payments).

The PDF is built by `services/exports/reportPdf.js` (`loadReportBundle()` +
`generateReportPdfBuffer()`, pdfkit): cover block, money in the period,
bookings/chairs/frequency (weekly + weekday tables), booking detail with a
totals row, all customers' details, ageing and top debtors, payments received,
fleet utilisation, and an "important information" highlights section. Page
numbers are stamped after layout via `bufferPages` + `switchToPage` (a
`pageAdded` handler must not draw text — it re-enters the line wrapper mid-break).

## 12. Security notes

- CORS is an allowlist (`CORS_ORIGINS`), credentials enabled for the refresh cookie.
- Request sanitisation strips `$…` and `…​.…` keys before validation.
- ID document fields are encrypted with `ID_ENCRYPTION_KEY`.
- Job endpoints are protected by `JOBS_SECRET`.
- Rate limits live in `src/middleware/limits.js`.
- Passwords are hashed; refresh tokens are stored hashed and rotated.
