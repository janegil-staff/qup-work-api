// src/controllers/stripeController.js
// Stripe Connect: each company connects its own Stripe account and gets the card payments
// for its invoices there. The webhook marks invoices as paid and keeps the account status.

import { Company } from "../models/Company.js";
import { Invoice } from "../models/Invoice.js";
import { env } from "../config/env.js";
import { stripe } from "../config/stripe.js";
import { badRequest, notFound } from "../utils/httpError.js";
import { subscriptionChanged, subscriptionCheckoutDone } from "./billingController.js";
import { invoicePaid } from "../services/notify.js";

const status = (company) => ({
  connected: Boolean(company.stripe?.accountId),
  chargesEnabled: Boolean(company.stripe?.chargesEnabled),
  detailsSubmitted: Boolean(company.stripe?.detailsSubmitted),
});

async function findCompany(req) {
  const company = await Company.findById(req.companyId);
  if (!company) throw notFound("COMPANY_NOT_FOUND", "Company not found");
  return company;
}

/** POST /api/stripe/connect — owner: a link to Stripe's sign-up for the company's account. */
export async function startConnect(req, res) {
  const company = await findCompany(req);
  if (!company.stripe?.accountId) {
    const account = await stripe().accounts.create({
      type: "express",
      country: company.country || "NO",
      email: company.email || req.user.email,
      business_profile: { name: company.name },
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      metadata: { companyId: String(company._id) },
    });
    company.stripe = { accountId: account.id, chargesEnabled: Boolean(account.charges_enabled), detailsSubmitted: Boolean(account.details_submitted) };
    await company.save();
  }
  const link = await stripe().accountLinks.create({
    account: company.stripe.accountId,
    type: "account_onboarding",
    refresh_url: `${env.WEB_URL}/settings/payments?retry=1`,
    return_url: `${env.WEB_URL}/settings/payments?done=1`,
  });
  res.json({ url: link.url, stripe: status(company) });
}

/** GET /api/stripe/connect — owner and office: is the account ready for card payments? (Asks Stripe.) */
export async function connectStatus(req, res) {
  const company = await findCompany(req);
  if (company.stripe?.accountId) {
    const account = await stripe().accounts.retrieve(company.stripe.accountId);
    company.stripe.chargesEnabled = Boolean(account.charges_enabled);
    company.stripe.detailsSubmitted = Boolean(account.details_submitted);
    await company.save();
  }
  res.json({ stripe: status(company) });
}

/** A paid Checkout session marks its invoice as paid, once. */
async function sessionPaid(session, account) {
  if (session.payment_status !== "paid") return;
  const { invoiceId, companyId } = session.metadata || {};
  if (!invoiceId || !companyId) return;
  const company = await Company.findById(companyId);
  // the event must come from this company's own account
  if (!company?.stripe?.accountId || company.stripe.accountId !== account) return;
  const invoice = await Invoice.findOne({ _id: invoiceId, company: companyId });
  if (!invoice || invoice.status === "paid") return;
  if (invoice.status !== "sent") {
    console.warn(`Stripe: card payment for invoice ${invoice.number}, which is ${invoice.status}; refund it in Stripe if needed`);
    return;
  }
  invoice.status = "paid";
  invoice.paidAt = new Date((session.created ?? Date.now() / 1000) * 1000);
  invoice.payment = {
    method: "card",
    amount: session.amount_total,
    stripeSessionId: session.id,
    stripePaymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id,
  };
  await invoice.save();
  invoicePaid(invoice);
}

async function accountUpdated(account) {
  const company = await Company.findOne({ "stripe.accountId": account.id });
  if (!company) return;
  company.stripe.chargesEnabled = Boolean(account.charges_enabled);
  company.stripe.detailsSubmitted = Boolean(account.details_submitted);
  await company.save();
}

/** POST /api/stripe/webhook — raw body, checked against the signing secrets. */
export async function stripeWebhook(req, res) {
  const signature = req.get("stripe-signature");
  const secrets = [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(Boolean);
  if (!signature || !secrets.length || !Buffer.isBuffer(req.body)) throw badRequest("BAD_SIGNATURE", "Not a signed Stripe event");
  let event = null;
  for (const secret of secrets) {
    try {
      event = stripe().webhooks.constructEvent(req.body, signature, secret);
      break;
    } catch {
      // try the next secret
    }
  }
  if (!event) throw badRequest("BAD_SIGNATURE", "Not a signed Stripe event");

  // event.account is set for events from a company's connected account (invoice payments);
  // the subscription events must come from Qup's own account
  const fromCompany = Boolean(event.account);
  const object = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      if (fromCompany) await sessionPaid(object, event.account);
      else if (object.mode === "subscription") await subscriptionCheckoutDone(object);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      if (!fromCompany) await subscriptionChanged(object);
      break;
    case "account.updated":
      if (fromCompany) await accountUpdated(object);
      break;
    default:
      break;
  }
  res.json({ received: true });
}
