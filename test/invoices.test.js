// test/invoices.test.js
// Invoices end to end: drafts from finished jobs, numbering without gaps, KID, PDFs, the
// customer's pay link, Stripe Connect, the webhook, credit notes and manual payments.
// Stripe is a real client with its network calls replaced, so webhook signatures are real.
// Like db.test.js: a real MongoDB with MONGODB_URI set, otherwise in-memory stand-ins.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import Stripe from "stripe";
import { createReplica, createSync, memoryStorage } from "fieldsync";
import { memoryServerStore } from "fieldsync/server";
import { createApp } from "../src/app.js";
import { connectDb } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { useSyncStore } from "../src/config/sync.js";
import { useStripe } from "../src/config/stripe.js";
import { Company } from "../src/models/Company.js";
import { User } from "../src/models/User.js";
import { Customer } from "../src/models/Customer.js";
import { Job } from "../src/models/Job.js";
import { Counter } from "../src/models/Counter.js";
import { Invoice } from "../src/models/Invoice.js";
import { kidFor } from "../src/utils/payments.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { pdfText } from "./helpers/pdfText.js";
import { settled } from "../src/utils/background.js";

const uri = process.env.MONGODB_URI;

/** A Stripe client that never calls Stripe: the calls are recorded and answered here. */
function fakeStripe() {
  const client = new Stripe("sk_test_not_real");
  const calls = [];
  const account = { id: "acct_test123", charges_enabled: false, details_submitted: false };
  client.accounts.create = async (params) => (calls.push(["accounts.create", params]), { ...account });
  client.accounts.retrieve = async (id) => (calls.push(["accounts.retrieve", id]), { ...account });
  client.accountLinks.create = async (params) => (calls.push(["accountLinks.create", params]), { url: "https://connect.stripe.com/setup/e/acct_test123/abc" });
  client.checkout.sessions.create = async (params, options) => (calls.push(["checkout.sessions.create", params, options]), { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
  return { client, calls, account };
}

describe(uri ? "invoices with MongoDB" : "invoices with the in-memory stand-ins", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (s) => ({ authorization: `Bearer ${s.accessToken}` });
  const binary = (req) =>
    req.buffer(true).parse((r, done) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c)).on("end", () => done(null, Buffer.concat(chunks)));
    });
  const stripe = fakeStripe();
  let kari; // owner
  let per; // office
  let ola; // worker
  let other; // another company
  let hansen;
  let job;
  let first; // invoice 1
  let payToken;

  before(async () => {
    if (!uri) {
      useFakeModels([Company, User, Customer, Job, Counter, Invoice], {
        User: ["email"],
        Company: ["orgNumber"],
        Job: [["company", "number"]],
        Counter: [["company", "key"]],
        Invoice: [["company", "number"], "payToken"],
      });
      useSyncStore(memoryServerStore());
    } else {
      const url = new URL(uri);
      url.pathname = `/qupwork_test_inv_${Date.now()}`;
      await connectDb(url.toString());
    }
    useStripe(stripe.client);
    Object.assign(env, { STRIPE_WEBHOOK_SECRET: "whsec_platform", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_connect", WEB_URL: "https://qupwork.test" });

    kari = (await api().post("/api/auth/register").send({ companyName: "Rør & Varme AS", orgNumber: "923609016", name: "Kari", email: "kari@inv.no", password: "longenough1" })).body;
    other = (await api().post("/api/auth/register").send({ companyName: "Elektro AS", name: "Ali", email: "ali@inv.no", password: "longenough1" })).body;
    const invite = async (name, email, role) => {
      const inv = await api().post("/api/users/invite").set(auth(kari)).send({ name, email, role });
      return (await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: `${name}-password` })).body;
    };
    per = await invite("Per", "per@inv.no", "office");
    ola = await invite("Ola", "ola@inv.no", "worker");
    hansen = (
      await api()
        .post("/api/customers")
        .set(auth(kari))
        .send({ name: "Hansen Eiendom AS", orgNumber: "974760673", email: "post@hansen.no", address: { street: "Storgata 1", postalCode: "0155", city: "Oslo" } })
    ).body.customer;
    job = (
      await api()
        .post("/api/jobs")
        .set(auth(kari))
        .send({ title: "Nytt bad", customer: hansen.id, scheduledStart: "2027-01-05T07:00:00Z", scheduledEnd: "2027-01-05T15:00:00Z", assignees: [ola.user.id] })
    ).body.job;

    // Ola does the job and logs hours and materials on the phone
    const replica = await createReplica({ storage: memoryStorage(), key: `job:${job.id}` });
    const sync = createSync({
      queue: replica.queue,
      send: async (ops) => (await api().post(`/api/jobs/${job.id}/sync`).set(auth(ola)).send({ ops })).body.results,
      pull: () => replica.pull(async (cursor) => (await api().get(`/api/jobs/${job.id}/changes?since=${cursor ?? ""}`).set(auth(ola))).body),
    });
    await replica.put("hours", "h1", { user: ola.user.id, date: "2027-01-05", minutes: 240 });
    await replica.put("hours", "h2", { user: ola.user.id, date: "2027-01-06", minutes: 90 });
    await replica.put("materials", "m1", { name: "Flislim", quantity: 3, unit: "sekk" });
    await sync.run();
    await api().post(`/api/jobs/${job.id}/status`).set(auth(ola)).send({ status: "in_progress" });
  });
  after(async () => {
    await settled(); // emails and push still on their way
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("invoice settings: the bank account is checked; only the owner sets them", async () => {
    const bad = await api().patch("/api/company").set(auth(kari)).send({ invoiceSettings: { bankAccount: "1234 56 78901" } });
    assert.equal(bad.status, 400);
    assert.equal((await api().patch("/api/company").set(auth(per)).send({ invoiceSettings: { hourlyRate: 1 } })).status, 403);
    const ok = await api().patch("/api/company").set(auth(kari)).send({ invoiceSettings: { bankAccount: "8601 11 17947", hourlyRate: 89000, useKid: true } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.company.invoiceSettings, { bankAccount: "86011117947", hourlyRate: 89000, paymentTermsDays: 14, vatRegistered: true, useKid: true });
  });

  test("only finished jobs for the customer can be invoiced", async () => {
    const notDone = await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, jobs: [job.id] });
    assert.equal(notDone.body.error.code, "JOBS_NOT_READY");
    await api().post(`/api/jobs/${job.id}/status`).set(auth(ola)).send({ status: "done" });
    const other2 = (await api().post("/api/customers").set(auth(kari)).send({ name: "Berit" })).body.customer;
    const wrong = await api().post("/api/invoices").set(auth(per)).send({ customer: other2.id, jobs: [job.id] });
    assert.equal(wrong.body.error.code, "JOBS_NOT_READY");
    assert.match(wrong.body.error.details[0].message, /another customer/);
    assert.equal((await api().post("/api/invoices").set(auth(ola)).send({ customer: hansen.id })).status, 403);
  });

  test("a draft from the job: hours at the hourly rate, materials to price", async () => {
    const res = await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, jobs: [job.id] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    first = res.body.invoice;
    assert.equal(first.status, "draft");
    assert.equal(first.number, undefined); // numbers come when sent
    assert.deepEqual(
      first.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice, l.vatRate]),
      [
        ["Arbeid #1 Nytt bad", 5.5, "t", 89000, 25],
        ["Flislim", 3, "sekk", 0, 25],
      ],
    );
    assert.equal(first.totals.gross, 611875); // 4 895,00 + 25 % VAT
    assert.equal(first.customer.name, "Hansen Eiendom AS");
    assert.equal(first.payUrl, undefined);
    const again = await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, jobs: [job.id] });
    assert.equal(again.body.error.code, "ALREADY_INVOICED");
  });

  test("sending: every line needs a price; then number, KID, due date; the job is invoiced", async () => {
    const missing = await api().post(`/api/invoices/${first.id}/send`).set(auth(per));
    assert.equal(missing.body.error.code, "MISSING_PRICE");
    const lines = first.lines.map(({ job: _job, ...l }) => (l.description === "Flislim" ? { ...l, unitPrice: 54900 } : l));
    const priced = await api().patch(`/api/invoices/${first.id}`).set(auth(per)).send({ lines, note: "Takk for oppdraget!" });
    assert.equal(priced.body.invoice.totals.gross, 817750);
    const sent = await api().post(`/api/invoices/${first.id}/send`).set(auth(per));
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    first = sent.body.invoice;
    assert.equal(first.status, "sent");
    assert.equal(first.number, 1);
    assert.equal(first.kid, kidFor(1));
    assert.equal((new Date(first.dueDate) - new Date(first.issueDate)) / 86_400_000, 14);
    assert.equal(first.seller.bankAccount, "86011117947");
    assert.equal(first.buyer.name, "Hansen Eiendom AS");
    assert.match(first.payUrl, /^https:\/\/qupwork\.test\/pay\/[\w-]{20,}$/);
    payToken = first.payUrl.split("/").pop();

    const theJob = (await api().get(`/api/jobs/${job.id}`).set(auth(per))).body.job;
    assert.equal(theJob.status, "invoiced");
    assert.equal(theJob.history.at(-1).note, "Invoice 1");
    assert.equal((await api().patch(`/api/invoices/${first.id}`).set(auth(per)).send({ note: "x" })).body.error.code, "INVOICE_LOCKED");
    assert.equal((await api().delete(`/api/invoices/${first.id}`).set(auth(per))).body.error.code, "INVOICE_LOCKED");
    assert.equal((await api().post(`/api/invoices/${first.id}/send`).set(auth(per))).body.error.code, "ALREADY_SENT");
  });

  test("deleted drafts use no number, so sent invoices have no gaps", async () => {
    const lines = [{ description: "Befaring", quantity: 1, unitPrice: 150000 }];
    const draft = (await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, lines })).body.invoice;
    assert.equal((await api().delete(`/api/invoices/${draft.id}`).set(auth(per))).status, 204);
    const next = (await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, lines, dueDays: 30 })).body.invoice;
    const sent = (await api().post(`/api/invoices/${next.id}/send`).set(auth(per))).body.invoice;
    assert.equal(sent.number, 2);
    assert.equal((new Date(sent.dueDate) - new Date(sent.issueDate)) / 86_400_000, 30);
  });

  test("the invoice PDF has what a Norwegian invoice must show", async () => {
    const res = await binary(api().get(`/api/invoices/${first.id}/pdf`).set(auth(per)));
    assert.equal(res.headers["content-type"], "application/pdf");
    assert.match(res.headers["content-disposition"], /invoice-1\.pdf/);
    const text = pdfText(res.body);
    for (const part of ["Faktura", "Rør & Varme AS", "Org.nr. 923 609 016 MVA", "Hansen Eiendom AS", "0155 Oslo", "Org.nr. 974 760 673", "Fakturanr.", kidFor(1), "8601 11 17947", "Arbeid #1 Nytt bad", "5,5", "890,00", "4 895,00", "1 647,00", "MVA 25 % av 6 542,00", "1 635,50", "Å betale (kr)", "8 177,50", "Takk for oppdraget!"]) {
      assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
    }
    assert.ok(!text.includes("Betal med kort"), "no card link before Stripe is connected");
    const en = pdfText((await binary(api().get(`/api/invoices/${first.id}/pdf?lang=en`).set(auth(per)))).body);
    assert.ok(en.includes("Invoice") && en.includes("8,177.50") && en.includes("Amount due (NOK)"), en);
  });

  test("the customer's pay link: no sign-in, no card until Stripe is connected", async () => {
    const res = await api().get(`/api/pay/${payToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.invoice.number, 1);
    assert.equal(res.body.invoice.totals.gross, 817750);
    assert.equal(res.body.invoice.buyer.email, undefined);
    assert.equal(res.body.canPayByCard, false);
    assert.equal((await api().post(`/api/pay/${payToken}/checkout`)).body.error.code, "NO_CARD_PAYMENTS");
    assert.equal((await api().get("/api/pay/not-a-real-token-at-all-123")).status, 404);
    const pdf = await binary(api().get(`/api/pay/${payToken}/pdf`));
    assert.ok(pdfText(pdf.body).includes("8 177,50"));
  });

  test("Stripe Connect: the owner connects the company's own account", async () => {
    assert.equal((await api().post("/api/stripe/connect").set(auth(per))).status, 403);
    const res = await api().post("/api/stripe/connect").set(auth(kari));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.url, "https://connect.stripe.com/setup/e/acct_test123/abc");
    assert.deepEqual(res.body.stripe, { connected: true, chargesEnabled: false, detailsSubmitted: false });
    const created = stripe.calls.find((c) => c[0] === "accounts.create")[1];
    assert.equal(created.type, "express");
    assert.equal(created.country, "NO");
    assert.equal(stripe.calls.find((c) => c[0] === "accountLinks.create")[1].return_url, "https://qupwork.test/settings/payments?done=1");
    // asking again makes no second account
    await api().post("/api/stripe/connect").set(auth(kari));
    assert.equal(stripe.calls.filter((c) => c[0] === "accounts.create").length, 1);
    // Stripe says the account is ready
    Object.assign(stripe.account, { charges_enabled: true, details_submitted: true });
    const status = await api().get("/api/stripe/connect").set(auth(per));
    assert.deepEqual(status.body.stripe, { connected: true, chargesEnabled: true, detailsSubmitted: true });
  });

  test("the customer pays by card: Checkout on the company's account", async () => {
    assert.equal((await api().get(`/api/pay/${payToken}`)).body.canPayByCard, true);
    const pdf = pdfText((await binary(api().get(`/api/invoices/${first.id}/pdf`).set(auth(per)))).body);
    assert.ok(pdf.includes(`Betal med kort: https://qupwork.test/pay/${payToken}`), pdf);
    const res = await api().post(`/api/pay/${payToken}/checkout`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.url, "https://checkout.stripe.com/c/pay/cs_test_1");
    const [, params, options] = stripe.calls.find((c) => c[0] === "checkout.sessions.create");
    assert.deepEqual(options, { stripeAccount: "acct_test123" });
    assert.equal(params.line_items[0].price_data.unit_amount, 817750);
    assert.equal(params.line_items[0].price_data.currency, "nok");
    assert.equal(params.customer_email, "post@hansen.no");
    assert.equal(params.metadata.invoiceId, first.id);
    assert.equal(params.payment_intent_data.application_fee_amount, undefined);
  });

  test("the webhook: only signed events, only from the company's own account, once", async () => {
    const event = (account, overrides = {}) => ({
      id: "evt_1",
      object: "event",
      type: "checkout.session.completed",
      account,
      data: { object: { id: "cs_test_1", object: "checkout.session", payment_status: "paid", amount_total: 817750, payment_intent: "pi_1", created: 1800000000, metadata: { invoiceId: first.id, companyId: first.company }, ...overrides } },
    });
    const post = (payload, secret) =>
      api()
        .post("/api/stripe/webhook")
        .set("content-type", "application/json")
        .set("stripe-signature", stripe.client.webhooks.generateTestHeaderString({ payload, secret }))
        .send(payload);
    const status = async () => (await api().get(`/api/invoices/${first.id}`).set(auth(per))).body.invoice.status;

    assert.equal((await post(JSON.stringify(event("acct_test123")), "whsec_wrong")).status, 400);
    assert.equal((await api().post("/api/stripe/webhook").set("content-type", "application/json").send("{}")).status, 400);
    assert.equal((await post(JSON.stringify(event("acct_someone_else")), "whsec_connect")).status, 200);
    assert.equal(await status(), "sent");
    assert.equal((await post(JSON.stringify(event("acct_test123", { payment_status: "unpaid" })), "whsec_connect")).status, 200);
    assert.equal(await status(), "sent");

    const ok = await post(JSON.stringify(event("acct_test123")), "whsec_connect");
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { received: true });
    const paid = (await api().get(`/api/invoices/${first.id}`).set(auth(per))).body.invoice;
    assert.equal(paid.status, "paid");
    assert.deepEqual(paid.payment, { method: "card", amount: 817750, stripeSessionId: "cs_test_1", stripePaymentIntent: "pi_1" });
    assert.equal(paid.paidAt, new Date(1800000000 * 1000).toISOString());
    assert.equal((await post(JSON.stringify(event("acct_test123")), "whsec_connect")).status, 200); // again: no change
    assert.equal((await api().post(`/api/pay/${payToken}/checkout`)).body.error.code, "NOT_PAYABLE");
    const pdf = pdfText((await binary(api().get(`/api/invoices/${first.id}/pdf`).set(auth(per)))).body);
    assert.ok(pdf.includes("Betalt") && !pdf.includes("Betal med kort"), pdf);
  });

  test("account.updated from Stripe keeps the account status", async () => {
    const payload = JSON.stringify({ id: "evt_2", object: "event", type: "account.updated", account: "acct_test123", data: { object: { id: "acct_test123", object: "account", charges_enabled: false, details_submitted: true } } });
    const res = await api().post("/api/stripe/webhook").set("content-type", "application/json").set("stripe-signature", stripe.client.webhooks.generateTestHeaderString({ payload, secret: "whsec_connect" })).send(payload);
    assert.equal(res.status, 200);
    const company = (await api().get("/api/company").set(auth(kari))).body.company;
    assert.equal(company.stripe.chargesEnabled, false);
    Object.assign(stripe.account, { charges_enabled: true });
    await api().get("/api/stripe/connect").set(auth(kari));
  });

  test("a credit note cancels an invoice; the job is done again and can be invoiced anew", async () => {
    assert.equal((await api().post(`/api/invoices/${first.id}/credit`).set(auth(per)).send({})).status, 400);
    const res = await api().post(`/api/invoices/${first.id}/credit`).set(auth(per)).send({ reason: "Feil timepris" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.invoice.status, "credited");
    const credit = res.body.credit;
    assert.equal(credit.type, "credit");
    assert.equal(credit.number, 3);
    assert.equal(credit.totals.gross, -817750);
    assert.equal(credit.payUrl, undefined);
    assert.equal((await api().get(`/api/jobs/${job.id}`).set(auth(per))).body.job.status, "done");
    assert.equal((await api().post(`/api/invoices/${first.id}/credit`).set(auth(per)).send({ reason: "igjen" })).body.error.code, "CANNOT_CREDIT");
    const pdf = pdfText((await binary(api().get(`/api/invoices/${credit.id}/pdf`).set(auth(per)))).body);
    assert.ok(pdf.includes("Kreditnota") && pdf.includes("Krediterer faktura 1") && pdf.includes("Årsak: Feil timepris") && pdf.includes("-8 177,50"), pdf);
    const anew = await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, jobs: [job.id] });
    assert.equal(anew.status, 201);
    assert.equal((await api().get(`/api/pay/${payToken}`)).body.canPayByCard, false);
  });

  test("a bank payment is marked by hand; lists filter by status and overdue", async () => {
    const two = (await api().get("/api/invoices?status=sent&type=invoice").set(auth(per))).body.invoices;
    assert.deepEqual(two.map((i) => i.number), [2]);
    await Invoice.updateOne({ _id: two[0].id }, { $set: { dueDate: new Date("2026-01-01T00:00:00Z") } });
    const overdue = (await api().get("/api/invoices?status=overdue").set(auth(per))).body.invoices;
    assert.deepEqual(overdue.map((i) => [i.number, i.overdue]), [[2, true]]);
    const paid = await api().post(`/api/invoices/${two[0].id}/paid`).set(auth(per)).send({ method: "bank", paidAt: "2027-02-01T10:00:00Z" });
    assert.equal(paid.body.invoice.status, "paid");
    assert.equal(paid.body.invoice.payment.method, "bank");
    assert.equal((await api().post(`/api/invoices/${two[0].id}/paid`).set(auth(per)).send({})).body.error.code, "CANNOT_MARK_PAID");
    assert.deepEqual((await api().get("/api/invoices?status=overdue").set(auth(per))).body.invoices, []);
    const all = (await api().get("/api/invoices").set(auth(per))).body;
    assert.equal(all.total, 4); // 1 credited, 2 paid, 3 credit note, 4 draft
    assert.deepEqual((await api().get("/api/invoices?type=credit").set(auth(per))).body.invoices.map((i) => i.number), [3]);
  });

  test("companies never see each other's invoices", async () => {
    assert.equal((await api().get(`/api/invoices/${first.id}`).set(auth(other))).status, 404);
    assert.equal((await api().get("/api/invoices").set(auth(other))).body.total, 0);
    assert.equal((await api().post(`/api/invoices/${first.id}/credit`).set(auth(other)).send({ reason: "x" })).status, 404);
  });
});
