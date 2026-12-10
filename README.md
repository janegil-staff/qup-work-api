# Qup Work – API

The API behind **Qup Work**: jobs for trades firms, from the office to the job site. The office plans and sends out jobs; workers do them on their phones, also where there is no coverage; the customer signs, and the job is invoiced.

This repository is the Node.js API. It is built step by step: step 1 laid the foundation, step 2 added customers and jobs, step 3 the job workspace that works offline, step 4 photos, the customer's signature and the PDF report, step 5 invoices and card payments, step 5b quotes and the Qup Work subscription, step 6 emails and push messages.

| Repository | What it is |
| --- | --- |
| **qupwork-api** (this one) | The API |
| qupwork-app | The iPhone and Android app (coming) |
| qupwork-web | The website and the office's web app (coming) |

## What's in it so far

- **Companies:** a firm registers with its name and, in Norway, its organisation number (checked with the MOD11 check digit).
- **People and roles:** the **owner** runs the company account, **office** staff plan and invite, and **workers** do the jobs. Every request is limited to the user's own company.
- **Invites:** the owner or office invites people by email; they accept with a link and choose a password. Invites expire after 7 days and can be sent again.
- **Sign-in:** email and password, a short-lived access token and a refresh token. Changing someone's role, turning them off or signing out ends their sessions at once, on every device.
- **Safety:** passwords hashed with bcrypt, the same answer for a wrong email and a wrong password, at least one active owner always, rate limits on sign-in, Helmet and CORS.
- **Customers:** private people or businesses, with address and contact details. Search by name, email, phone or town. A customer with jobs is archived rather than deleted, so old jobs keep their customer.
- **Jobs:** each company numbers its jobs 1, 2, 3 … A job has a customer, an address (the customer's by default), a time and the people on it. With a time and people it is scheduled at once, otherwise it is a draft.
- **Double bookings:** if someone is already on another job at the same time, the answer carries a `DOUBLE_BOOKED` warning. The office decides; nothing is blocked.
- **Who sees what:** owner and office see and plan all jobs. Workers see only the jobs they are on, and may start and finish them.
- **Job workspace, offline:** each job has a checklist, notes, hours and materials. Phones write them without coverage and sync later with [fieldsync](https://www.npmjs.com/package/fieldsync). Two people editing the same item offline both keep their changes, field by field. Every field is checked on the server; a bad value is parked on the phone instead of retried forever. An invoiced job is locked.
- **Photos:** the phone uploads straight to Cloudinary with a signature from the API, into the job's own folder. Images never pass through the API.
- **The customer's signature:** drawn on the phone, offline too, and saved with the job.
- **Job report as a PDF:** the job, customer, checklist, hours with totals, materials, notes, photos and the signature, in Norwegian or English.
- **Invoices:** a draft from finished jobs (the hours at the company's hourly rate, and the materials to price), or with your own lines. Sending gives it its number, KID and due date and locks it and its jobs. Numbers have no gaps, since drafts get none. Mistakes are fixed with a credit note, not by deleting. VAT is worked out per rate. Invoice PDFs in Norwegian or English.
- **Quotes:** drafts with lines, sent with a number and a valid-until date. The customer accepts or declines with the link in the quote (or by phone, and the office records it). An accepted quote becomes a job, and can be invoiced at its fixed price.
- **Card payments:** each company connects its own Stripe account (Stripe Connect). The customer opens the link on the invoice, sees it without signing in and pays by card with Stripe Checkout; the webhook marks it paid. Bank payments are marked by hand.
- **Subscription:** 30 days' trial without a card, then a subscription through Stripe Checkout, managed in Stripe's customer portal. Without a plan, a company can still read everything but not change anything; phones keep their changes until the plan is back.
- **Emails:** invoices, reminders, credit notes, quotes and job reports go to the customer with the PDF attached, in the customer's language, from "Company via Qup Work" with replies going to the company. Invites go to new colleagues. Every invoice and quote records whether its email went.
- **Push messages:** workers get a push when they are put on a job, when its time changes and when it is cancelled. The office gets one when a worker finishes, when a customer answers a quote and when an invoice is paid by card. In Norwegian or English, as each person chooses.
- **PDFs in every alphabet:** the PDFs embed DejaVu Sans, so Polish, Lithuanian and Cyrillic names, and signs like m², come out right.
- **One error shape:** every error answers `{ error: { code, message, details? } }`, with stable codes the app can translate.

## Built with

Node.js 20+ · Express 5 · MongoDB with Mongoose · fieldsync · Cloudinary · Stripe · Resend · Expo push · PDFKit · zod · JSON Web Tokens · bcryptjs · Helmet · express-rate-limit · plain JavaScript (ES modules)

## Run it

```bash
cp .env.example .env     # set MONGODB_URI and JWT_SECRET
npm install
npm run dev              # http://localhost:4000/api
```

`GET /api/health` answers 200 when the database is connected.

## Tests

```bash
npm test
```

The tests cover the flow from registering a company to planning, assigning and finishing jobs, and keeping companies apart. Without `MONGODB_URI` they run against an in-memory stand-in for the database calls; with it, against a real MongoDB in a temporary database that is dropped afterwards:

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
