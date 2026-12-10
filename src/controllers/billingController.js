// src/controllers/billingController.js
// Qup Work's subscription for a company, through Stripe Billing on Qup's own Stripe account:
// Checkout to start it, the customer portal to change card, see receipts or cancel.

import { Company } from "../models/Company.js";
import { env } from "../config/env.js";
import { stripe } from "../config/stripe.js";
import { HttpError, badRequest, notFound } from "../utils/httpError.js";
import { planFromStripe, planStatus } from "../utils/plan.js";

async function findCompany(req) {
  const company = await Company.findById(req.companyId);
  if (!company) throw notFound("COMPANY_NOT_FOUND", "Company not found");
  return company;
}

/** GET /api/billing — owner and office. */
export async function getBilling(req, res) {
  res.json({ billing: planStatus(await findCompany(req)) });
}

/** POST /api/billing/checkout — owner: Stripe Checkout for the subscription → { url }. The trial carries over. */
export async function startSubscription(req, res) {
  if (!env.STRIPE_PRICE_ID) throw new HttpError(503, "BILLING_NOT_SET_UP", "Subscriptions are not set up on the server");
  const company = await findCompany(req);
  if (company.plan === "active") throw badRequest("ALREADY_SUBSCRIBED", "The company already has a subscription; manage it in the billing portal");
  const sub = company.subscription || {};
  // Stripe wants a trial end at least 48 hours ahead
  const trialEnd = company.trialEndsAt && company.trialEndsAt - Date.now() > 48 * 3_600_000 ? Math.floor(company.trialEndsAt / 1000) : undefined;
  const companyId = String(company._id);
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
    ...(sub.customerId ? { customer: sub.customerId } : { customer_email: company.email || req.user.email }),
    client_reference_id: companyId,
    metadata: { companyId },
    subscription_data: { metadata: { companyId }, ...(trialEnd ? { trial_end: trialEnd } : {}) },
    allow_promotion_codes: true,
    success_url: `${env.WEB_URL}/settings/billing?done=1`,
    cancel_url: `${env.WEB_URL}/settings/billing`,
  });
  res.json({ url: session.url });
}

/** POST /api/billing/portal — owner: Stripe's page to change card, see receipts or cancel → { url }. */
export async function openPortal(req, res) {
  const company = await findCompany(req);
  if (!company.subscription?.customerId) throw badRequest("NO_SUBSCRIPTION", "Start a subscription first");
  const session = await stripe().billingPortal.sessions.create({ customer: company.subscription.customerId, return_url: `${env.WEB_URL}/settings/billing` });
  res.json({ url: session.url });
}

// ── From the webhook (events on Qup's own account only) ──

/** Checkout finished: remember the Stripe customer and subscription. */
export async function subscriptionCheckoutDone(session) {
  const companyId = session.metadata?.companyId || session.client_reference_id;
  if (!companyId || session.mode !== "subscription") return;
  const company = await Company.findById(companyId);
  if (!company) return;
  const id = (v) => (typeof v === "string" ? v : v?.id);
  company.subscription = { ...company.subscription?.toObject?.(), customerId: id(session.customer), subscriptionId: id(session.subscription) };
  await company.save();
}

/** A subscription was created, changed or ended: keep its status and the plan. */
export async function subscriptionChanged(sub) {
  const company =
    (sub.metadata?.companyId && (await Company.findById(sub.metadata.companyId))) || (await Company.findOne({ "subscription.customerId": sub.customer }));
  if (!company) return;
  // an old subscription ending must not end a newer one
  if (company.subscription?.subscriptionId && company.subscription.subscriptionId !== sub.id && sub.status === "canceled") return;
  const periodEnd = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  company.subscription = {
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    subscriptionId: sub.id,
    status: sub.status,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : undefined,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
  };
  const plan = planFromStripe(sub.status);
  if (plan) company.plan = plan;
  await company.save();
}
