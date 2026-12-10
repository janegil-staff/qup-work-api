// test/quotes.test.js
// Quotes end to end: drafts, sending, the customer's answer by link or by phone, expiry,
// the job an accepted quote becomes, PDFs, and a fixed-price invoice from the quote.
// Like db.test.js: a real MongoDB with MONGODB_URI set, otherwise in-memory stand-ins.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import { memoryServerStore } from "fieldsync/server";
import { createApp } from "../src/app.js";
import { connectDb } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { useSyncStore } from "../src/config/sync.js";
import { Company } from "../src/models/Company.js";
import { User } from "../src/models/User.js";
import { Customer } from "../src/models/Customer.js";
import { Job } from "../src/models/Job.js";
import { Counter } from "../src/models/Counter.js";
import { Invoice } from "../src/models/Invoice.js";
import { Quote } from "../src/models/Quote.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { pdfText } from "./helpers/pdfText.js";
import { settled } from "../src/utils/background.js";

const uri = process.env.MONGODB_URI;

describe(uri ? "quotes with MongoDB" : "quotes with the in-memory stand-ins", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (s) => ({ authorization: `Bearer ${s.accessToken}` });
  const binary = (req) =>
    req.buffer(true).parse((r, done) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c)).on("end", () => done(null, Buffer.concat(chunks)));
    });
  const lines = [
    { description: "Nytt bad, fastpris", quantity: 1, unit: "stk", unitPrice: 18000000 },
    { description: "Rivning og bortkjøring", quantity: 1, unit: "stk", unitPrice: 1500000 },
  ];
  let kari; // owner
  let ola; // worker
  let other;
  let hansen;
  let first; // quote 1
  let token;

  const newQuote = async (title, extra = {}) => (await api().post("/api/quotes").set(auth(kari)).send({ customer: hansen.id, title, lines, ...extra })).body.quote;
  const sendQuote = async (title, extra) => (await api().post(`/api/quotes/${(await newQuote(title, extra)).id}/send`).set(auth(kari))).body.quote;
  const tokenOf = (q) => q.url.split("/").pop();

  before(async () => {
    if (!uri) {
      useFakeModels([Company, User, Customer, Job, Counter, Invoice, Quote], {
        User: ["email"],
        Company: ["orgNumber"],
        Job: [["company", "number"]],
        Counter: [["company", "key"]],
        Invoice: [["company", "number"], "payToken"],
        Quote: [["company", "number"], "token"],
      });
      useSyncStore(memoryServerStore());
    } else {
      const url = new URL(uri);
      url.pathname = `/qupwork_test_quotes_${Date.now()}`;
      await connectDb(url.toString());
    }
    env.WEB_URL = "https://qupwork.test";
    kari = (await api().post("/api/auth/register").send({ companyName: "Rør & Varme AS", orgNumber: "923609016", name: "Kari", email: "kari@q.no", password: "longenough1" })).body;
    other = (await api().post("/api/auth/register").send({ companyName: "Elektro AS", name: "Ali", email: "ali@q.no", password: "longenough1" })).body;
    await api().patch("/api/company").set(auth(kari)).send({ invoiceSettings: { bankAccount: "86011117947" } });
    const inv = await api().post("/api/users/invite").set(auth(kari)).send({ name: "Ola", email: "ola@q.no", role: "worker" });
    ola = (await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: "ola-password" })).body;
    hansen = (
      await api()
        .post("/api/customers")
        .set(auth(kari))
        .send({ name: "Hansen", email: "per@hansen.no", address: { street: "Storgata 1", postalCode: "0155", city: "Oslo" } })
    ).body.customer;
  });
  after(async () => {
    await settled(); // emails and push still on their way
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("a draft quote: no number, totals as you go; workers can't see quotes", async () => {
    first = await newQuote("Nytt bad", { description: "Komplett bad i 2. etasje", note: "Pris gjelder ved oppstart innen mars." });
    assert.equal(first.status, "draft");
    assert.equal(first.number, undefined);
    assert.equal(first.totals.gross, 24375000);
    assert.equal(first.url, undefined);
    assert.equal(first.validDays, 30);
    const patched = await api().patch(`/api/quotes/${first.id}`).set(auth(kari)).send({ validDays: 14 });
    assert.equal(patched.body.quote.validDays, 14);
    assert.equal((await api().get("/api/quotes").set(auth(ola))).status, 403);
    assert.equal((await api().get(`/api/quotes/${first.id}`).set(auth(other))).status, 404);
    const empty = await newQuote("Tom", { lines: [] });
    assert.equal((await api().post(`/api/quotes/${empty.id}/send`).set(auth(kari))).body.error.code, "NO_LINES");
    assert.equal((await api().delete(`/api/quotes/${empty.id}`).set(auth(kari))).status, 204);
  });

  test("sending: number, valid until, a link for the customer; then locked", async () => {
    const res = await api().post(`/api/quotes/${first.id}/send`).set(auth(kari));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    first = res.body.quote;
    assert.equal(first.number, 1);
    assert.equal((new Date(first.validUntil) - new Date(first.issueDate)) / 86_400_000, 14);
    assert.equal(first.buyer.name, "Hansen");
    assert.match(first.url, /^https:\/\/qupwork\.test\/quote\/[\w-]{20,}$/);
    token = tokenOf(first);
    assert.equal((await api().patch(`/api/quotes/${first.id}`).set(auth(kari)).send({ title: "x" })).body.error.code, "QUOTE_LOCKED");
    assert.equal((await api().post(`/api/quotes/${first.id}/send`).set(auth(kari))).body.error.code, "ALREADY_SENT");
  });

  test("the quote PDF: title, valid until, the link to accept", async () => {
    const text = pdfText((await binary(api().get(`/api/quotes/${first.id}/pdf`).set(auth(kari)))).body);
    for (const part of ["Tilbud", "Tilbudsnr.", "Gyldig til", "Nytt bad", "Komplett bad i 2. etasje", "Nytt bad, fastpris", "180 000,00", "Totalt (kr)", "243 750,00", `Godta tilbudet: https://qupwork.test/quote/${token}`, "Pris gjelder ved oppstart innen mars."]) {
      assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
    }
    assert.ok(!text.includes("8601 11 17947"), "no bank account on a quote");
    const en = pdfText((await binary(api().get(`/api/quote/${token}/pdf?lang=en`))).body);
    assert.ok(en.includes("Quote") && en.includes("Valid until") && en.includes("Accept the quote:"), en);
  });

  test("PDFs show every alphabet: Polish, Lithuanian, Ukrainian, and m²", async () => {
    const name = "Łukasz Wójcik, Žemaitė & Олена Коваль";
    const customer = (await api().post("/api/customers").set(auth(kari)).send({ name })).body.customer;
    const quote = (await api().post("/api/quotes").set(auth(kari)).send({ customer: customer.id, title: "Flislegging 6 m²", lines })).body.quote;
    const text = pdfText((await binary(api().get(`/api/quotes/${quote.id}/pdf`).set(auth(kari)))).body);
    assert.ok(text.includes(name) && text.includes("Flislegging 6 m²"), text);
    await api().delete(`/api/quotes/${quote.id}`).set(auth(kari));
  });

  test("the customer opens the link and accepts: the quote becomes a job", async () => {
    const seen = await api().get(`/api/quote/${token}`);
    assert.equal(seen.status, 200);
    assert.equal(seen.body.quote.title, "Nytt bad");
    assert.equal(seen.body.quote.buyer.email, undefined);
    assert.equal(seen.body.quote.expired, false);
    assert.equal((await api().post(`/api/quote/${token}/accept`).send({})).status, 400);
    const res = await api().post(`/api/quote/${token}/accept`).send({ name: "Per Hansen" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.quote.status, "accepted");
    assert.equal(res.body.quote.acceptedBy, "Per Hansen");
    assert.equal((await api().post(`/api/quote/${token}/accept`).send({ name: "Per" })).body.error.code, "ALREADY_ANSWERED");
    assert.equal((await api().post(`/api/quote/${token}/decline`).send({})).body.error.code, "ALREADY_ANSWERED");

    const quote = (await api().get(`/api/quotes/${first.id}`).set(auth(kari))).body.quote;
    assert.equal(quote.answeredVia, "link");
    const job = (await api().get(`/api/jobs/${quote.job}`).set(auth(kari))).body.job;
    assert.equal(job.title, "Nytt bad");
    assert.equal(job.description, "Komplett bad i 2. etasje");
    assert.equal(job.status, "draft");
    assert.equal(job.address.city, "Oslo");
    assert.equal(job.customer.name, "Hansen");
    assert.equal(job.history[0].note, "From quote 1");
    const pdf = pdfText((await binary(api().get(`/api/quote/${token}/pdf`))).body);
    assert.ok(pdf.includes("Godtatt") && pdf.includes("av Per Hansen") && !pdf.includes("Godta tilbudet"), pdf);
  });

  test("declined by link; accepted by phone; drafts have no public link", async () => {
    const two = await sendQuote("Varmepumpe");
    const declined = await api().post(`/api/quote/${tokenOf(two)}/decline`).send({ reason: "For dyrt" });
    assert.equal(declined.body.quote.status, "declined");
    assert.equal((await api().get(`/api/quotes/${two.id}`).set(auth(kari))).body.quote.declineReason, "For dyrt");

    const three = await sendQuote("Service");
    const phone = await api().post(`/api/quotes/${three.id}/accept`).set(auth(kari)).send({ name: "Per Hansen (telefon)" });
    assert.equal(phone.status, 200);
    assert.equal(phone.body.quote.answeredVia, "office");
    assert.equal(phone.body.job.number, 2);

    const draft = await newQuote("Utkast");
    const draftToken = (await Quote.findById(draft.id)).token;
    assert.equal((await api().get(`/api/quote/${draftToken}`)).status, 404);
    assert.equal((await api().get("/api/quote/not-a-real-token-at-all-123")).status, 404);
  });

  test("an expired quote can't be accepted, and is listed as expired", async () => {
    const four = await sendQuote("Gammelt tilbud");
    await Quote.updateOne({ _id: four.id }, { $set: { validUntil: new Date("2026-01-01T00:00:00Z") } });
    assert.equal((await api().get(`/api/quote/${tokenOf(four)}`)).body.quote.expired, true);
    assert.equal((await api().post(`/api/quote/${tokenOf(four)}/accept`).send({ name: "Per" })).body.error.code, "QUOTE_EXPIRED");
    assert.deepEqual((await api().get("/api/quotes?status=expired").set(auth(kari))).body.quotes.map((q) => q.number), [4]);
    assert.deepEqual((await api().get("/api/quotes?status=accepted").set(auth(kari))).body.quotes.map((q) => q.number).sort(), [1, 3]);
  });

  test("a fixed-price invoice from the accepted quote, once", async () => {
    const res = await api().post("/api/invoices").set(auth(kari)).send({ customer: hansen.id, quote: first.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.invoice.lines.map((l) => [l.description, l.unitPrice]), [
      ["Nytt bad, fastpris", 18000000],
      ["Rivning og bortkjøring", 1500000],
    ]);
    assert.equal(res.body.invoice.totals.gross, 24375000);
    assert.equal(res.body.invoice.quote, first.id);
    assert.equal((await api().post("/api/invoices").set(auth(kari)).send({ customer: hansen.id, quote: first.id })).body.error.code, "ALREADY_INVOICED");
    const declined = (await api().get("/api/quotes?status=declined").set(auth(kari))).body.quotes[0];
    assert.equal((await api().post("/api/invoices").set(auth(kari)).send({ customer: hansen.id, quote: declined.id })).body.error.code, "QUOTE_NOT_ACCEPTED");
    const berit = (await api().post("/api/customers").set(auth(kari)).send({ name: "Berit" })).body.customer;
    assert.equal((await api().post("/api/invoices").set(auth(kari)).send({ customer: berit.id, quote: first.id })).body.error.code, "INVALID_QUOTE");
  });
});
