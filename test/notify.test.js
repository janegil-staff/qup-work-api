// test/notify.test.js
// Emails and push messages: invites, push to workers about their jobs, invoices, reminders,
// credit notes and quotes to customers with their PDFs, job reports, and the office hearing
// about answered quotes and card payments. The mail and push services are stand-ins that
// record what would have been sent. Like db.test.js: a real MongoDB with MONGODB_URI set.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import Stripe from "stripe";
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
import { Quote } from "../src/models/Quote.js";
import { useMailer } from "../src/services/mailer.js";
import { usePush } from "../src/services/push.js";
import { settled } from "../src/utils/background.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { pdfText } from "./helpers/pdfText.js";

const uri = process.env.MONGODB_URI;

describe(uri ? "emails and push with MongoDB" : "emails and push with the in-memory stand-ins", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (s) => ({ authorization: `Bearer ${s.accessToken}` });
  const mails = [];
  const pushes = [];
  const deadTokens = new Set();
  const stripe = new Stripe("sk_test_not_real");
  let kari; // owner
  let per; // office
  let ola; // worker, English
  let siv; // worker
  let hansen; // customer with email
  let berit; // customer without email

  const mailTo = (to) => mails.filter((m) => m.to === to);
  const pushesTo = (token) => pushes.filter((p) => p.to === token);
  const attachment = (mail) => Buffer.from(mail.attachments[0].content, "base64");
  const clear = () => {
    mails.length = 0;
    pushes.length = 0;
  };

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
      url.pathname = `/qupwork_test_notify_${Date.now()}`;
      await connectDb(url.toString());
    }
    useMailer(async (mail) => {
      if (mail.to === "bounce@example.no") throw new Error("Mailbox does not exist");
      mails.push(mail);
      return `email_${mails.length}`;
    });
    usePush(async (messages) => {
      pushes.push(...messages);
      return messages.map((m) => (deadTokens.has(m.to) ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok", id: "ticket" }));
    });
    useStripe(stripe);
    Object.assign(env, { WEB_URL: "https://qupwork.test", MAIL_FROM: "Qup Work <noreply@qupwork.test>", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_connect" });

    kari = (await api().post("/api/auth/register").send({ companyName: "Rør & Varme AS", name: "Kari", email: "kari@n.no", password: "longenough1" })).body;
    await api().patch("/api/company").set(auth(kari)).send({ email: "post@rorvarme.no", invoiceSettings: { bankAccount: "86011117947", hourlyRate: 89000 } });
    hansen = (await api().post("/api/customers").set(auth(kari)).send({ name: "Hansen <Eiendom>", email: "per@hansen.no", address: { street: "Storgata 1", city: "Oslo" } })).body.customer;
    berit = (await api().post("/api/customers").set(auth(kari)).send({ name: "Berit", language: "en" })).body.customer;
  });
  after(async () => {
    await settled();
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("invites are emailed, from the company, in the chosen language", async () => {
    const accept = async (inv, password) => (await api().post("/api/auth/accept-invite").send({ token: inv.inviteToken, password })).body;
    const perInv = (await api().post("/api/users/invite").set(auth(kari)).send({ name: "Per", email: "per@n.no", role: "office" })).body;
    const olaInv = (await api().post("/api/users/invite").set(auth(kari)).send({ name: "Ola", email: "ola@n.no", role: "worker", language: "en" })).body;
    const sivInv = (await api().post("/api/users/invite").set(auth(kari)).send({ name: "Siv", email: "siv@n.no", role: "worker" })).body;
    assert.equal(olaInv.emailedTo, "ola@n.no");
    await settled();
    const [toPer] = mailTo("per@n.no");
    assert.equal(toPer.subject, "Kari har invitert deg til Rør & Varme AS i Qup Work");
    assert.equal(toPer.from, '"Rør & Varme AS via Qup Work" <noreply@qupwork.test>');
    assert.equal(toPer.replyTo, "kari@n.no");
    assert.ok(toPer.text.includes(`https://qupwork.test/invite/${perInv.inviteToken}`));
    assert.equal(mailTo("ola@n.no")[0].subject, "Kari invited you to Rør & Varme AS on Qup Work");
    per = await accept(perInv, "per-password");
    ola = await accept(olaInv, "ola-password");
    siv = await accept(sivInv, "siv-password");
  });

  test("push tokens: one phone, one user; bad tokens refused", async () => {
    assert.equal((await api().post("/api/me/push-tokens").set(auth(ola)).send({ token: "not-a-token" })).status, 400);
    assert.equal((await api().post("/api/me/push-tokens").set(auth(ola)).send({ token: "ExponentPushToken[shared]" })).status, 204);
    // the same phone signs in as Siv: the token moves to her
    await api().post("/api/me/push-tokens").set(auth(siv)).send({ token: "ExponentPushToken[shared]" });
    await api().post("/api/me/push-tokens").set(auth(ola)).send({ token: "ExponentPushToken[ola]" });
    await api().post("/api/me/push-tokens").set(auth(ola)).send({ token: "ExponentPushToken[ola-old]" });
    await api().post("/api/me/push-tokens").set(auth(per)).send({ token: "ExponentPushToken[per]" });
    await api().post("/api/me/push-tokens").set(auth(kari)).send({ token: "ExponentPushToken[kari]" });
    const tokens = async (id) => (await User.findById(id).select("+pushTokens")).pushTokens.map((t) => t.token);
    assert.deepEqual(await tokens(ola.user.id), ["ExponentPushToken[ola-old]", "ExponentPushToken[ola]"]);
    assert.deepEqual(await tokens(siv.user.id), ["ExponentPushToken[shared]"]);
    assert.equal((await api().get("/api/me").set(auth(ola))).body.user.pushTokens, undefined); // never shown
    assert.equal((await api().delete("/api/me/push-tokens").set(auth(ola)).send({ token: "ExponentPushToken[ola-old]" })).status, 204);
    assert.deepEqual(await tokens(ola.user.id), ["ExponentPushToken[ola]"]);
  });

  test("workers get a push for a new job, a new time and a cancellation, in their language", async () => {
    clear();
    const job = (
      await api()
        .post("/api/jobs")
        .set(auth(per))
        .send({ title: "Nytt bad", customer: hansen.id, scheduledStart: "2027-01-05T07:00:00Z", scheduledEnd: "2027-01-05T15:00:00Z", assignees: [ola.user.id] })
    ).body.job;
    await settled();
    assert.deepEqual(pushesTo("ExponentPushToken[ola]").map((p) => [p.title, p.body, p.data]), [["New job #1", "Nytt bad · 05/01 08:00 · Storgata 1, Oslo", { type: "job", jobId: job.id }]]);
    assert.equal(pushesTo("ExponentPushToken[per]").length, 0); // not to whoever made it

    clear();
    await api().patch(`/api/jobs/${job.id}`).set(auth(per)).send({ scheduledStart: "2027-01-06T07:00:00Z", scheduledEnd: "2027-01-06T15:00:00Z", assignees: [ola.user.id, siv.user.id] });
    await settled();
    assert.deepEqual(pushesTo("ExponentPushToken[ola]").map((p) => p.title), ["New time for #1"]);
    assert.deepEqual(pushesTo("ExponentPushToken[shared]").map((p) => [p.title, p.body]), [["Ny jobb #1", "Nytt bad · 06.01 kl. 08:00 · Storgata 1, Oslo"]]);

    clear();
    await api().patch(`/api/jobs/${job.id}`).set(auth(per)).send({ title: "Nytt bad, 2. etasje" });
    await settled();
    assert.equal(pushes.length, 0); // nothing that concerns the workers

    clear();
    await api().post(`/api/jobs/${job.id}/status`).set(auth(per)).send({ status: "cancelled", reason: "Kunden er syk" });
    await settled();
    assert.deepEqual(pushesTo("ExponentPushToken[shared]").map((p) => [p.title, p.body]), [["Avlyst: #1", "Nytt bad, 2. etasje · Kunden er syk"]]);
    assert.equal(pushesTo("ExponentPushToken[ola]").length, 1);
  });

  test("the office hears when a worker finishes; dead phones are forgotten", async () => {
    const job = (
      await api().post("/api/jobs").set(auth(per)).send({ title: "Service", customer: hansen.id, scheduledStart: "2027-01-07T07:00:00Z", assignees: [ola.user.id] })
    ).body.job;
    await api().post(`/api/jobs/${job.id}/status`).set(auth(ola)).send({ status: "in_progress" });
    clear();
    deadTokens.add("ExponentPushToken[per]");
    await api().post(`/api/jobs/${job.id}/status`).set(auth(ola)).send({ status: "done" });
    await settled();
    assert.deepEqual(pushesTo("ExponentPushToken[per]").map((p) => [p.title, p.body]), [["Ferdig: #2", "Ola har fullført Service"]]);
    assert.deepEqual((await User.findById(per.user.id).select("+pushTokens")).pushTokens, []);
    deadTokens.clear();
    await api().post("/api/me/push-tokens").set(auth(per)).send({ token: "ExponentPushToken[per]" });
  });

  test("a sent invoice is emailed to the customer with its PDF", async () => {
    clear();
    const draft = (await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, lines: [{ description: "Befaring", quantity: 1, unitPrice: 150000 }] })).body.invoice;
    const sent = (await api().post(`/api/invoices/${draft.id}/send`).set(auth(per))).body.invoice;
    assert.deepEqual([sent.email.to, sent.email.status], ["per@hansen.no", "sending"]);
    await settled();
    const [mail] = mailTo("per@hansen.no");
    assert.equal(mail.subject, "Faktura 1 fra Rør & Varme AS");
    assert.equal(mail.from, '"Rør & Varme AS via Qup Work" <noreply@qupwork.test>');
    assert.equal(mail.replyTo, "post@rorvarme.no");
    assert.ok(mail.text.includes("Å betale: 1 875,00 kr") && mail.text.includes("Konto: 8601 11 17947") && mail.text.includes("Merk med: Faktura 1"), mail.text);
    assert.ok(mail.html.includes("Hei Hansen &lt;Eiendom&gt;,") && !mail.html.includes("<Eiendom>"), "names are escaped");
    assert.equal(mail.attachments[0].filename, "faktura-1.pdf");
    assert.ok(pdfText(attachment(mail)).includes("1 875,00"));
    const after = (await api().get(`/api/invoices/${draft.id}`).set(auth(per))).body.invoice;
    assert.equal(after.email.status, "sent");
  });

  test("sending without email, to another address, and when the email fails", async () => {
    const line = [{ description: "Arbeid", quantity: 1, unitPrice: 100000 }];
    const make = async () => (await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, lines: line })).body.invoice;
    clear();
    const quiet = (await api().post(`/api/invoices/${(await make()).id}/send`).set(auth(per)).send({ email: false })).body.invoice;
    assert.equal(quiet.email.status, "skipped");
    const other = (await api().post(`/api/invoices/${(await make()).id}/send`).set(auth(per)).send({ to: "Regnskap@Hansen.no" })).body.invoice;
    const bounced = (await api().post(`/api/invoices/${(await make()).id}/send`).set(auth(per)).send({ to: "bounce@example.no" })).body.invoice;
    await settled();
    assert.deepEqual(mails.map((m) => m.to), ["regnskap@hansen.no"]);
    assert.equal((await api().get(`/api/invoices/${other.id}`).set(auth(per))).body.invoice.email.status, "sent");
    const failed = (await api().get(`/api/invoices/${bounced.id}`).set(auth(per))).body.invoice.email;
    assert.deepEqual([failed.status, failed.error], ["failed", "Mailbox does not exist"]);
    // a customer without an email address: sent, not emailed
    const forBerit = (await api().post("/api/invoices").set(auth(per)).send({ customer: berit.id, lines: line })).body.invoice;
    assert.equal((await api().post(`/api/invoices/${forBerit.id}/send`).set(auth(per))).body.invoice.email.status, "skipped");
    assert.equal(quiet.status, "sent");
  });

  test("reminders and credit notes are emailed too", async () => {
    clear();
    const first = (await api().get("/api/invoices?status=sent&type=invoice").set(auth(per))).body.invoices.find((i) => i.number === 1);
    const reminded = await api().post(`/api/invoices/${first.id}/remind`).set(auth(per));
    assert.equal(reminded.status, 200, JSON.stringify(reminded.body));
    assert.equal(reminded.body.invoice.reminders.length, 1);
    const forBerit = (await api().get(`/api/invoices?customer=${berit.id}`).set(auth(per))).body.invoices[0];
    assert.equal((await api().post(`/api/invoices/${forBerit.id}/remind`).set(auth(per))).body.error.code, "NO_EMAIL");
    const credited = await api().post(`/api/invoices/${first.id}/credit`).set(auth(per)).send({ reason: "Feil pris" });
    assert.equal(credited.status, 201);
    assert.equal((await api().post(`/api/invoices/${first.id}/remind`).set(auth(per))).body.error.code, "CANNOT_REMIND");
    await settled();
    assert.deepEqual(mailTo("per@hansen.no").map((m) => m.subject), ["Påminnelse: faktura 1 fra Rør & Varme AS", `Kreditnota ${credited.body.credit.number} fra Rør & Varme AS`]);
    const creditMail = mailTo("per@hansen.no")[1];
    assert.ok(creditMail.text.includes("Faktura 1 er kreditert") && creditMail.text.includes("Årsak: Feil pris"), creditMail.text);
    assert.ok(pdfText(attachment(creditMail)).includes("Kreditnota"));
  });

  test("quotes are emailed; the office hears the answer by push and email", async () => {
    clear();
    const draft = (await api().post("/api/quotes").set(auth(per)).send({ customer: hansen.id, title: "Varmepumpe", lines: [{ description: "Varmepumpe montert", quantity: 1, unitPrice: 2500000 }] })).body.quote;
    const sent = (await api().post(`/api/quotes/${draft.id}/send`).set(auth(per))).body.quote;
    await settled();
    const [mail] = mailTo("per@hansen.no");
    assert.equal(mail.subject, "Tilbud 1 fra Rør & Varme AS: Varmepumpe");
    assert.ok(mail.text.includes(`Se og svar på tilbudet: ${sent.url}`), mail.text);
    assert.equal(mail.attachments[0].filename, "tilbud-1.pdf");
    assert.equal((await api().get(`/api/quotes/${draft.id}`).set(auth(per))).body.quote.email.status, "sent");

    clear();
    await api().post(`/api/quote/${sent.url.split("/").pop()}/accept`).send({ name: "Per Hansen" });
    await settled();
    assert.deepEqual(pushesTo("ExponentPushToken[per]").map((p) => [p.title, p.body]), [["Tilbud 1 godtatt: Varmepumpe", "Ny jobb #3"]]);
    assert.ok(mailTo("per@n.no")[0].text.includes("Per Hansen godtok tilbudet. Jobb #3 er laget som utkast"));

    clear();
    const second = (await api().post("/api/quotes").set(auth(per)).send({ customer: hansen.id, title: "Sluk", lines: [{ description: "Sluk", quantity: 1, unitPrice: 300000 }] })).body.quote;
    const sent2 = (await api().post(`/api/quotes/${second.id}/send`).set(auth(per)).send({ email: false })).body.quote;
    await api().post(`/api/quote/${sent2.url.split("/").pop()}/decline`).send({ reason: "Fant en billigere" });
    await settled();
    assert.equal(mailTo("per@hansen.no").length, 0);
    assert.deepEqual(pushesTo("ExponentPushToken[per]").map((p) => [p.title, p.body]), [["Tilbud 2 avslått: Sluk", "Fant en billigere"]]);
  });

  test("the job report is emailed to the customer, in the customer's language", async () => {
    clear();
    const job = (await api().get("/api/jobs?q=%232").set(auth(per))).body.jobs[0];
    assert.equal((await api().post(`/api/jobs/${job.id}/report/send`).set(auth(ola))).status, 403);
    const res = await api().post(`/api/jobs/${job.id}/report/send`).set(auth(per));
    assert.equal(res.status, 202);
    assert.deepEqual(res.body, { to: "per@hansen.no" });
    await settled();
    const [mail] = mailTo("per@hansen.no");
    assert.equal(mail.subject, "Arbeidsrapport #2: Service");
    assert.equal(mail.attachments[0].filename, "arbeidsrapport-2.pdf");
    assert.ok(pdfText(attachment(mail)).includes("Arbeidsrapport"));

    const forBerit = (await api().post("/api/jobs").set(auth(per)).send({ title: "Garden tap", customer: berit.id })).body.job;
    assert.equal((await api().post(`/api/jobs/${forBerit.id}/report/send`).set(auth(per))).body.error.code, "NO_EMAIL");
    await api().post(`/api/jobs/${forBerit.id}/report/send`).set(auth(per)).send({ to: "berit@example.no" });
    await settled();
    const [english] = mailTo("berit@example.no");
    assert.equal(english.subject, "Job report #4: Garden tap");
    assert.ok(pdfText(attachment(english)).includes("Job report"));
  });

  test("a card payment: the one who made the invoice gets a push and an email", async () => {
    await Company.updateOne({ _id: kari.company.id }, { $set: { stripe: { accountId: "acct_n", chargesEnabled: true, detailsSubmitted: true } } });
    const draft = (await api().post("/api/invoices").set(auth(per)).send({ customer: hansen.id, lines: [{ description: "Arbeid", quantity: 2, unitPrice: 89000 }] })).body.invoice;
    const sent = (await api().post(`/api/invoices/${draft.id}/send`).set(auth(per)).send({ email: false })).body.invoice;
    clear();
    const payload = JSON.stringify({
      id: "evt_paid",
      object: "event",
      type: "checkout.session.completed",
      account: "acct_n",
      data: { object: { id: "cs_n", object: "checkout.session", payment_status: "paid", amount_total: sent.totals.gross, payment_intent: "pi_n", metadata: { invoiceId: sent.id, companyId: sent.company } } },
    });
    await api().post("/api/stripe/webhook").set("content-type", "application/json").set("stripe-signature", stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_connect" })).send(payload);
    await settled();
    assert.deepEqual(pushesTo("ExponentPushToken[per]").map((p) => [p.title, p.body]), [[`Faktura ${sent.number} er betalt`, "2 225,00 kr · Hansen <Eiendom>"]]);
    assert.ok(mailTo("per@n.no")[0].text.includes("betalte 2 225,00 kr med kort"));
  });
});
