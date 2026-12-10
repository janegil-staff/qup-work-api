// test/billing.test.js
// Qup Work's own subscription: the trial, Stripe Checkout and the portal, the webhook keeping
// the plan, and what a company can do without a plan (read, but not change).
// Like db.test.js: a real MongoDB with MONGODB_URI set, otherwise in-memory stand-ins.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import Stripe from "stripe";
import { createApp } from "../src/app.js";
import { connectDb } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { useStripe } from "../src/config/stripe.js";
import { Company } from "../src/models/Company.js";
import { User } from "../src/models/User.js";
import { Customer } from "../src/models/Customer.js";
import { Job } from "../src/models/Job.js";
import { Counter } from "../src/models/Counter.js";
import { planFromStripe, planStatus } from "../src/utils/plan.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { settled } from "../src/utils/background.js";

const uri = process.env.MONGODB_URI;

test("plan: trial days, and Stripe's statuses", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const trial = planStatus({ plan: "trial", trialEndsAt: new Date("2027-01-20T12:00:00Z") }, now);
  assert.deepEqual([trial.access, trial.trialDaysLeft, trial.subscription], [true, 10, null]);
  assert.equal(planStatus({ plan: "trial", trialEndsAt: new Date("2027-01-09T12:00:00Z") }, now).access, false);
  assert.equal(planStatus({ plan: "active" }, now).access, true);
  assert.equal(planStatus({ plan: "cancelled" }, now).access, false);
  assert.deepEqual(["active", "trialing", "past_due", "canceled", "unpaid", "incomplete"].map(planFromStripe), ["active", "active", "active", "cancelled", "cancelled", null]);
});

describe(uri ? "billing with MongoDB" : "billing with the in-memory stand-ins", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (s) => ({ authorization: `Bearer ${s.accessToken}` });
  const stripe = new Stripe("sk_test_not_real");
  const calls = [];
  stripe.checkout.sessions.create = async (params) => (calls.push(["checkout", params]), { id: "cs_sub_1", url: "https://checkout.stripe.com/c/pay/cs_sub_1" });
  stripe.billingPortal.sessions.create = async (params) => (calls.push(["portal", params]), { url: "https://billing.stripe.com/p/session/abc" });
  let kari; // owner, trial ended
  let per; // office
  let fresh; // owner of a company still in its trial

  const webhook = (event) => {
    const payload = JSON.stringify({ object: "event", id: `evt_${Math.random()}`, ...event });
    return api()
      .post("/api/stripe/webhook")
      .set("content-type", "application/json")
      .set("stripe-signature", stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_platform" }))
      .send(payload);
  };
  const subscription = (status, extra = {}) => ({
    id: "sub_1",
    object: "subscription",
    customer: "cus_1",
    status,
    cancel_at_period_end: false,
    metadata: { companyId: kari.company.id },
    items: { data: [{ current_period_end: 1801000000 }] },
    ...extra,
  });

  before(async () => {
    if (!uri) {
      useFakeModels([Company, User, Customer, Job, Counter], { User: ["email"], Company: ["orgNumber"], Job: [["company", "number"]], Counter: [["company", "key"]] });
    } else {
      const url = new URL(uri);
      url.pathname = `/qupwork_test_billing_${Date.now()}`;
      await connectDb(url.toString());
    }
    useStripe(stripe);
    Object.assign(env, { STRIPE_WEBHOOK_SECRET: "whsec_platform", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_connect", WEB_URL: "https://qupwork.test", STRIPE_PRICE_ID: "" });
    kari = (await api().post("/api/auth/register").send({ companyName: "Rør & Varme AS", name: "Kari", email: "kari@b.no", password: "longenough1" })).body;
    fresh = (await api().post("/api/auth/register").send({ companyName: "Elektro AS", name: "Ali", email: "ali@b.no", password: "longenough1" })).body;
    const inv = await api().post("/api/users/invite").set(auth(kari)).send({ name: "Per", email: "per@b.no", role: "office" });
    per = (await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: "per-password" })).body;
    await api().post("/api/customers").set(auth(kari)).send({ name: "Hansen" });
    // Kari's trial ends
    await Company.updateOne({ _id: kari.company.id }, { $set: { trialEndsAt: new Date(Date.now() - 86_400_000) } });
  });
  after(async () => {
    await settled(); // emails and push still on their way
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("after the trial: everything can be read, nothing changed", async () => {
    const billing = (await api().get("/api/billing").set(auth(per))).body.billing;
    assert.deepEqual([billing.plan, billing.access, billing.trialDaysLeft], ["trial", false, 0]);
    assert.equal((await api().get("/api/customers").set(auth(per))).body.total, 1);
    assert.equal((await api().get("/api/jobs").set(auth(per))).status, 200);
    const blocked = await api().post("/api/customers").set(auth(per)).send({ name: "Ny" });
    assert.equal(blocked.status, 402);
    assert.equal(blocked.body.error.code, "PLAN_REQUIRED");
    assert.equal((await api().post("/api/quotes").set(auth(per)).send({})).status, 402);
    assert.equal((await api().post("/api/invoices").set(auth(per)).send({})).status, 402);
    // the company and its people can still be managed, so the owner can fix it
    assert.equal((await api().patch("/api/company").set(auth(kari)).send({ phone: "+47 22 00 00 00" })).status, 200);
    // a company in its trial is not affected
    assert.equal((await api().post("/api/customers").set(auth(fresh)).send({ name: "Kunde" })).status, 201);
    const freshBilling = (await api().get("/api/billing").set(auth(fresh))).body.billing;
    assert.ok(freshBilling.access && freshBilling.trialDaysLeft >= 29, JSON.stringify(freshBilling));
  });

  test("starting a subscription: owner only, through Stripe Checkout", async () => {
    assert.equal((await api().post("/api/billing/checkout").set(auth(kari))).body.error.code, "BILLING_NOT_SET_UP");
    env.STRIPE_PRICE_ID = "price_qupwork_month";
    assert.equal((await api().post("/api/billing/checkout").set(auth(per))).status, 403);
    const res = await api().post("/api/billing/checkout").set(auth(kari));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.url, "https://checkout.stripe.com/c/pay/cs_sub_1");
    const params = calls.at(-1)[1];
    assert.equal(params.mode, "subscription");
    assert.deepEqual(params.line_items, [{ price: "price_qupwork_month", quantity: 1 }]);
    assert.equal(params.customer_email, "kari@b.no");
    assert.equal(params.metadata.companyId, kari.company.id);
    assert.equal(params.subscription_data.trial_end, undefined); // the trial is over
    // a company still in its trial keeps the rest of it
    await api().post("/api/billing/checkout").set(auth(fresh));
    const freshParams = calls.at(-1)[1];
    const trialEnd = new Date((await api().get("/api/billing").set(auth(fresh))).body.billing.trialEndsAt);
    assert.equal(freshParams.subscription_data.trial_end, Math.floor(trialEnd / 1000));
    assert.equal((await api().post("/api/billing/portal").set(auth(kari))).body.error.code, "NO_SUBSCRIPTION");
  });

  test("the webhook keeps the plan: paid → active, cancelled → read-only again", async () => {
    // events from a company's connected account can't touch the subscription
    const sneaky = JSON.stringify({ object: "event", id: "evt_x", type: "customer.subscription.updated", account: "acct_someone", data: { object: subscription("active") } });
    await api().post("/api/stripe/webhook").set("content-type", "application/json").set("stripe-signature", stripe.webhooks.generateTestHeaderString({ payload: sneaky, secret: "whsec_connect" })).send(sneaky);
    assert.equal((await api().get("/api/billing").set(auth(kari))).body.billing.plan, "trial");

    await webhook({ type: "checkout.session.completed", data: { object: { id: "cs_sub_1", object: "checkout.session", mode: "subscription", customer: "cus_1", subscription: "sub_1", metadata: { companyId: kari.company.id } } } });
    assert.equal((await webhook({ type: "customer.subscription.created", data: { object: subscription("active") } })).status, 200);
    let billing = (await api().get("/api/billing").set(auth(kari))).body.billing;
    assert.equal(billing.plan, "active");
    assert.equal(billing.access, true);
    assert.deepEqual(billing.subscription, { status: "active", currentPeriodEnd: new Date(1801000000 * 1000).toISOString(), cancelAtPeriodEnd: false });
    assert.equal((await api().post("/api/customers").set(auth(per)).send({ name: "Ny" })).status, 201);
    assert.equal((await api().post("/api/billing/checkout").set(auth(kari))).body.error.code, "ALREADY_SUBSCRIBED");

    const portal = await api().post("/api/billing/portal").set(auth(kari));
    assert.equal(portal.body.url, "https://billing.stripe.com/p/session/abc");
    assert.deepEqual(calls.at(-1)[1], { customer: "cus_1", return_url: "https://qupwork.test/settings/billing" });

    // a failed card: Stripe retries, the company keeps working
    await webhook({ type: "customer.subscription.updated", data: { object: subscription("past_due") } });
    assert.equal((await api().get("/api/billing").set(auth(kari))).body.billing.access, true);
    // cancelled at the end of the period: still active until then
    await webhook({ type: "customer.subscription.updated", data: { object: subscription("active", { cancel_at_period_end: true }) } });
    billing = (await api().get("/api/billing").set(auth(kari))).body.billing;
    assert.equal(billing.subscription.cancelAtPeriodEnd, true);
    // an old subscription ending does not end the current one
    await webhook({ type: "customer.subscription.deleted", data: { object: subscription("canceled", { id: "sub_old" }) } });
    assert.equal((await api().get("/api/billing").set(auth(kari))).body.billing.plan, "active");
    // the period ends
    await webhook({ type: "customer.subscription.deleted", data: { object: subscription("canceled") } });
    billing = (await api().get("/api/billing").set(auth(kari))).body.billing;
    assert.deepEqual([billing.plan, billing.access, billing.subscription.status], ["cancelled", false, "canceled"]);
    assert.equal((await api().post("/api/customers").set(auth(per)).send({ name: "Enda en" })).status, 402);
    // they can subscribe again with the same Stripe customer
    await api().post("/api/billing/checkout").set(auth(kari));
    assert.equal(calls.at(-1)[1].customer, "cus_1");
  });
});
