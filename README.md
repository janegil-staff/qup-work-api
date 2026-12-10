# Qup Work – API

The Node.js API behind **Qup Work**, job management for trades firms – plumbers, electricians, carpenters – from the office to the job site. The office plans jobs and sends quotes; workers get their jobs on the phone and log checklists, hours, materials, photos and the customer's signature, also where there is no coverage; the office then invoices, and the customer pays by card or bank.

It is one of three parts:

| Repository | What it is |
| --- | --- |
| **qupwork-api** (this one) | The API: data, rules, sync, PDFs, payments, emails and push |
| [qupwork-app](https://github.com/janegil-staff/qupwork-app) | The iPhone and Android app for workers and the office |
| qupwork-web | The website, the office's web app, and the customer's pages for quotes and payments (coming) |

## How it works

```
quote ──accepted──► job ──planned──► on the phone, offline ──done──► report ──► invoice ──► paid
 (customer answers    (time and people;    (checklist, hours,           (PDF to the   (KID, card
  with a link)         push to workers)     materials, photos, signature) customer)    via Stripe)
```

## What it does

**Companies and people**
- Firms register with their Norwegian organisation number (checked with MOD11) and get 30 days' trial without a card, then a monthly subscription through Stripe.
- Three roles: the **owner** runs the account, the **office** plans and invoices, **workers** do the jobs. Every request is limited to the user's own company.
- Colleagues are invited by email. Sign-in with short-lived access tokens and refresh tokens; changing a role or turning someone off ends their sessions at once.

**Customers, quotes and jobs**
- Customers (private or business) with search, archiving and their own language for everything they receive.
- Quotes with lines and VAT, sent by email with a PDF. The customer accepts or declines with a link, without signing in; an accepted quote becomes a job.
- Jobs numbered per company, with a time, an address and the people on it. Double bookings give a warning, and clear rules say who may move a job from draft to done.

**The job workspace, offline**
- Each job has a checklist, notes, hours, materials, photos and the customer's signature, written on the phone without coverage and synced with [fieldsync](https://www.npmjs.com/package/fieldsync). Two people editing offline both keep their changes, field by field; every field is checked on the server.
- Photos go straight from the phone to Cloudinary, into the job's own folder.
- A PDF job report with everything above, emailed to the customer.

**Invoicing and payments**
- Invoices from finished jobs (hours at the company's rate, plus materials), from an accepted quote at a fixed price, or with your own lines.
- What a Norwegian invoice must have: numbers without gaps, KID (MOD10), MVA per rate, account number, copies of both parties, credit notes instead of deleting. PDFs in Norwegian or English, in every alphabet.
- Card payments to the company's own Stripe account (Stripe Connect), from a pay link on the invoice. Reminders by email, and bank payments marked by hand.

**Emails and push**
- Invoices, reminders, credit notes, quotes and reports to customers, from "Company via Qup Work" with replies to the company (Resend).
- Push messages to workers about their jobs, and to the office when a job is done, a quote is answered or an invoice is paid (Expo).

**Security**
- bcrypt passwords, rate limits, Helmet and CORS, signed Stripe webhooks kept apart by account, request validation with zod, and one error shape: `{ error: { code, message, details? } }`.

## Built with

Node.js 20+ · Express 5 · MongoDB with Mongoose · fieldsync · Stripe and Stripe Connect · Cloudinary · Resend · Expo push · PDFKit · zod · JSON Web Tokens · bcryptjs · Helmet · plain JavaScript (ES modules)

## Run it

```bash
cp .env.example .env     # at least MONGODB_URI and JWT_SECRET
npm install
npm run dev              # http://localhost:4000/api
```

`GET /api/health` answers 200 when the database is connected.

## Settings

From environment variables (`.env` in development, never committed). Everything but the database and the token secret is optional; a feature without its settings answers `503` with a clear code, or (email) writes to the log.

| Setting | What it does |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | Signs sign-in tokens; at least 32 characters, required in production |
| `ACCESS_TTL`, `REFRESH_TTL`, `INVITE_TTL_DAYS` | How long tokens and invites last (15m, 30d, 7) |
| `CORS_ORIGINS` | Websites allowed to call the API, comma-separated |
| `WEB_URL` | The website, for links in emails and back from Stripe |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Job photos |
| `STRIPE_SECRET_KEY` | Stripe, for card payments and the subscription |
| `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET` | Signing secrets of the two webhook destinations (see [Stripe](#stripe)) |
| `STRIPE_PRICE_ID` | The monthly price of the Qup Work subscription |
| `STRIPE_FEE_PERCENT` | Qup Work's share of card payments (default 0) |
| `RESEND_API_KEY`, `MAIL_FROM` | Email through Resend |
| `EXPO_ACCESS_TOKEN` | Only with Expo's enhanced push security |
| `PORT` | Port to listen on (default 4000) |

## Tests

```bash
npm test
```

94 tests cover the whole flow: registering, roles and sessions, customers, quotes and jobs, offline sync with real fieldsync phones, photos, PDFs, invoices and credit notes, Stripe Checkout and webhooks (with real signatures), the subscription, emails and push – and companies never seeing each other's data. Without `MONGODB_URI` they run against an in-memory stand-in for the database; with it, against a real MongoDB in a temporary database that is dropped afterwards:

```bash
MONGODB_URI="mongodb://127.0.0.1:27017" npm test
```

## API

| Method | Path | Who | What |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | anyone | A new company and its owner → `{ user, company, accessToken, refreshToken }` |
| POST | `/api/auth/login` | anyone | Sign in |
| POST | `/api/auth/refresh` | anyone | New tokens for a refresh token |
| POST | `/api/auth/accept-invite` | anyone | Accept an invite with its token and a password |
| POST | `/api/auth/logout` | signed in | Sign out on every device |
| GET, PATCH | `/api/me` | signed in | Your own details, and `language` (`nb` or `en`) for emails and push |
| POST, DELETE | `/api/me/push-tokens` | signed in | `{ token }`: this phone's Expo push token, on and off |
| GET | `/api/company` | signed in | Your company |
| PATCH | `/api/company` | owner | Change the company's details and `invoiceSettings` |
| GET | `/api/users`, `/api/users/:id` | signed in | The people in your company |
| POST | `/api/users/invite` | owner, office | Invite someone as office or worker, by email → `{ user, inviteToken, emailedTo }` |
| POST | `/api/users/:id/reinvite` | owner, office | A new invite link, emailed again |
| PATCH | `/api/users/:id` | owner | Change role, status (active or disabled), name or phone |
| DELETE | `/api/users/:id` | owner, office | Remove an invite that was never accepted |
| GET | `/api/customers?q=&archived=&page=&limit=` | owner, office | Customers, by name |
| POST | `/api/customers` | owner, office | A new customer |
| GET | `/api/customers/:id` | owner, office | A customer and how many jobs they have |
| PATCH | `/api/customers/:id` | owner, office | Change a customer; `{ "archived": true }` archives |
| DELETE | `/api/customers/:id` | owner, office | Delete a customer without jobs |
| GET | `/api/jobs?status=&from=&to=&assignee=&customer=&q=&page=&limit=` | signed in | Jobs by time; workers get only their own. `status` takes a comma list, `assignee=me` your own, `q=#12` job 12 |
| POST | `/api/jobs` | owner, office | A new job → `{ job, warnings }` |
| GET | `/api/jobs/:id` | signed in | One job, with customer and people |
| PATCH | `/api/jobs/:id` | owner, office | Change details, time (`null` clears it) or people → `{ job, warnings }` |
| POST | `/api/jobs/:id/status` | signed in | `{ status, reason? }` — move the job on (see below) |
| DELETE | `/api/jobs/:id` | owner, office | Delete a draft or cancelled job |
| POST | `/api/jobs/:id/sync` | on the job | fieldsync: `{ ops }` → `{ results }` |
| GET | `/api/jobs/:id/changes?since=` | on the job | fieldsync: `{ changes, cursor, more }` |
| GET | `/api/jobs/:id/workspace` | on the job | Checklist, notes, hours (with totals per person), materials, photos and the signature, with names |
| POST | `/api/jobs/:id/photos/sign` | on the job | A signed Cloudinary upload → `{ uploadUrl, fields }` |
| GET | `/api/jobs/:id/report.pdf?lang=nb\|en` | on the job | The job report as a PDF |
| POST | `/api/jobs/:id/report/send` | owner, office | `{ to? }`: email the report to the customer |
| GET | `/api/invoices?status=&type=&customer=&page=&limit=` | owner, office | Invoices, newest first. `status` takes a comma list; `overdue` means sent and past due |
| POST | `/api/invoices` | owner, office | A draft: `{ customer, jobs?, lines?, note?, dueDays? }` |
| GET, PATCH, DELETE | `/api/invoices/:id` | owner, office | One invoice; drafts can be changed and deleted |
| POST | `/api/invoices/:id/send` | owner, office | `{ email?, to? }`: number, KID and due date; the jobs become invoiced; emailed to the customer |
| POST | `/api/invoices/:id/remind` | owner, office | `{ to? }`: email a reminder for a sent, unpaid invoice |
| POST | `/api/invoices/:id/credit` | owner, office | `{ reason, email?, to? }` → a credit note, emailed; the jobs are done again |
| POST | `/api/invoices/:id/paid` | owner, office | `{ method: "bank" \| "other", paidAt? }` |
| GET | `/api/invoices/:id/pdf?lang=nb\|en` | owner, office | The invoice or credit note as a PDF |
| GET | `/api/quotes?status=&customer=&page=&limit=` | owner, office | Quotes, newest first; `status` also takes `expired` |
| POST | `/api/quotes` | owner, office | A draft: `{ customer, title, description?, lines?, note?, validDays? }` |
| GET, PATCH, DELETE | `/api/quotes/:id` | owner, office | One quote; drafts can be changed and deleted |
| POST | `/api/quotes/:id/send` | owner, office | `{ email?, to? }`: number and valid-until date; emailed to the customer |
| POST | `/api/quotes/:id/accept` | owner, office | `{ name }`: the customer said yes by phone → `{ quote, job }` |
| POST | `/api/quotes/:id/decline` | owner, office | `{ reason? }` |
| GET | `/api/quotes/:id/pdf?lang=nb\|en` | owner, office | The quote as a PDF |
| GET | `/api/quote/:token` | anyone with the link | The customer's view of the quote |
| GET | `/api/quote/:token/pdf` | anyone with the link | The PDF |
| POST | `/api/quote/:token/accept` | anyone with the link | `{ name }`: yes → the quote becomes a job |
| POST | `/api/quote/:token/decline` | anyone with the link | `{ reason? }` |
| GET | `/api/billing` | owner, office | Plan, trial days left, subscription |
| POST | `/api/billing/checkout` | owner | Start the subscription → `{ url }` to Stripe Checkout |
| POST | `/api/billing/portal` | owner | Stripe's page to change card, see receipts or cancel → `{ url }` |
| GET | `/api/pay/:token` | anyone with the link | The customer's view of the invoice |
| GET | `/api/pay/:token/pdf` | anyone with the link | The PDF |
| POST | `/api/pay/:token/checkout` | anyone with the link | Start a card payment → `{ url }` to Stripe Checkout |
| POST | `/api/stripe/connect` | owner | A link to set up the company's Stripe account → `{ url }` |
| GET | `/api/stripe/connect` | owner, office | Whether card payments are ready |
| POST | `/api/stripe/webhook` | Stripe | Payments, account changes and the subscription (signed) |

Send the access token as `Authorization: Bearer <token>`.

## How a job moves

```
draft ──► scheduled ──► in_progress ──► done ──► invoiced (later step)
  ▲  │         │  ▲          │            │
  │  └──► cancelled ◄────────┘            │
  └────────────┘  └── back to scheduled   └── reopened by the office
```

- **Scheduled** needs a time and at least one person. A scheduled job that loses its time or its people goes back to draft.
- **Cancelled** needs a reason. A cancelled job can be opened again as a draft.
- **Workers** may only start (scheduled → in progress) and finish (in progress → done) jobs they are on. Everything else is for the owner and office.
- Every change is kept in the job's `history`, with who made it and when.

## The job workspace

Each job is its own fieldsync tenant, so a phone only ever gets the jobs it may see. "On the job" above means owner and office, and workers on that job.

| Collection | Fields |
| --- | --- |
| `checklist` | `text`, `done`, `order`, `doneBy` (user id), `doneAt` |
| `notes` | `text`, `author` (user id), `createdAt` |
| `hours` | `user` (user id), `date` (`YYYY-MM-DD`), `minutes` (1–1440), `note` |
| `materials` | `name`, `quantity`, `unit`, `note` |
| `photos` | `publicId` (in `qupwork/jobs/<job id>/`), `caption`, `takenBy`, `takenAt`, `width`, `height` |
| `signature` | record id `customer`: `image` (PNG data URL, up to about 220 KB), `signedBy`, `signedAt`, `collectedBy` |

In the app, one replica per job:

```js
// lib/jobSync.js
import { createReplica, createSync } from "fieldsync";

export async function openJob(jobId, { storage, api, headers }) {
  const replica = await createReplica({ storage, key: `job:${jobId}` });
  const sync = createSync({
    queue: replica.queue,
    send: async (ops) => {
      const res = await fetch(`${api}/jobs/${jobId}/sync`, { method: "POST", headers: await headers(), body: JSON.stringify({ ops }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).results;
    },
    pull: () => replica.pull(async (cursor) => {
      const res = await fetch(`${api}/jobs/${jobId}/changes?since=${cursor ?? ""}`, { headers: await headers() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }),
  });
  return { replica, sync };
}

// replica.put("hours", id, { user: me.id, date: "2027-01-05", minutes: 240 })
```

A photo, from the phone:

```js
// lib/photos.js
const { uploadUrl, fields } = await (await fetch(`${api}/jobs/${jobId}/photos/sign`, { method: "POST", headers: await headers() })).json();
const form = new FormData();
Object.entries(fields).forEach(([k, v]) => form.append(k, String(v)));
form.append("file", { uri: photo.uri, type: "image/jpeg", name: "photo.jpg" });
const uploaded = await (await fetch(uploadUrl, { method: "POST", body: form })).json();
await replica.put("photos", uploaded.asset_id, { publicId: uploaded.public_id, width: uploaded.width, height: uploaded.height, takenBy: me.id, takenAt: new Date().toISOString() });
```

Without coverage, keep the photo on the phone and upload it when back online; the record follows.

The data is kept in MongoDB in fieldsync's collections (`sync_records`, `sync_ops`, `sync_counters`, `sync_pending`); their indexes are created at start-up.

## Invoices

Amounts are in øre (whole numbers): `89000` is 890,00 kr. A line is `{ description, quantity, unit?, unitPrice, vatRate }`, with `quantity` up to two decimals, `unitPrice` before VAT, and `vatRate` 25 (default), 15, 12 or 0.

```
draft ──send──► sent ──► paid (card through Stripe, or marked by hand)
  │               │        │
delete            └────────┴──credit──► credited  (+ a credit note with the next number)
```

Set the company's `invoiceSettings` first (`PATCH /api/company`):

| Field | |
| --- | --- |
| `bankAccount` | Norwegian account number, checked with MOD11 |
| `hourlyRate` | øre per hour, before VAT, for hours from jobs |
| `paymentTermsDays` | days to pay (default 14); `dueDays` on an invoice overrides it |
| `vatRegistered` | `false` gives lines from jobs 0 % VAT and drops "MVA" after the org number |
| `useKid` | `true` only with a KID (OCR) agreement with the bank; then each invoice gets a KID with a MOD10 check digit, otherwise customers pay with the invoice number |

To invoice an accepted quote at its price, create the invoice with `{ customer, quote }`; its lines are copied. Jobs given as well are then only linked (and become invoiced when it is sent); their hours and materials are not added.

A credited invoice that was paid by card is refunded in Stripe; Qup Work does not move money back.

### Stripe

1. In Stripe, turn on **Connect** and take the secret key (`STRIPE_SECRET_KEY`).
2. Add a webhook to `https://<api>/api/stripe/webhook` for **Your account** with `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`, and one for **Connected accounts** with `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `account.updated`. Their signing secrets go in `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`. Events from connected accounts can never change a subscription, and the platform's events can never mark an invoice paid.
3. The company's owner calls `POST /api/stripe/connect` and finishes Stripe's sign-up. Once `chargesEnabled` is true, invoices show a pay link.

4. For the subscription, make a product with a monthly Price and put its id in `STRIPE_PRICE_ID`. Turn on the customer portal (Settings → Billing → Customer portal) so owners can change card and cancel.

`STRIPE_FEE_PERCENT` gives Qup Work a share of each card payment, if you want one.

## Emails and push

Emails go through [Resend](https://resend.com): set `RESEND_API_KEY`, and verify the domain of `MAIL_FROM` in Resend. Without a key, emails are only written to the log, so development needs no mail account.

When sending an invoice or a quote, `{ "email": false }` skips the email and `{ "to": "…" }` sends it elsewhere. The invoice's or quote's `email` field then shows `sending`, `sent`, `failed` (with `error`) or `skipped` (no address). Emails and push messages are sent after the answer has gone out, so a slow mail service never slows down the app, and a failure never fails the request.

Push goes through Expo's push service. The app registers its token after sign-in, and removes it when signing out:

```js
// lib/push.js
import * as Notifications from "expo-notifications";

const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
await fetch(`${api}/me/push-tokens`, { method: "POST", headers: await headers(), body: JSON.stringify({ token }) });
```

A message's `data` says what to open: `{ type: "job", jobId }`, `{ type: "quote", quoteId }` or `{ type: "invoice", invoiceId }`. Phones Expo no longer knows are forgotten; a phone belongs to whoever signed in on it last.

## Project layout

```
src/server.js        start-up: database, then the web server; clean shutdown
src/config/          settings, the database, the fieldsync server, Stripe
src/app.js           Express: security, parsing, routes, errors
src/routes/          routes only
src/controllers/     the logic for each route
src/services/        the workspace for reading, quote and invoice rules, the PDFs and their fonts, email, push, who hears what
src/emails/          the email layout and texts
src/models/          Company, User, Customer, Job, Quote, Invoice, Counter (job, quote and invoice numbers)
src/validation/      what each request must look like
src/middleware/      sign-in and roles, the plan, validation, rate limits, errors
src/utils/           tokens, organisation numbers, bank accounts and KID, money and VAT, job status rules, workspace fields, Cloudinary, search, errors
test/                tests, with an in-memory stand-in for the database
```

---

© Qup DA. All rights reserved.
