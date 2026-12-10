// src/controllers/payController.js
// The customer's side, without signing in: the link in the invoice shows it, gives the PDF,
// and starts a card payment with Stripe Checkout on the company's own Stripe account.

import { Invoice } from "../models/Invoice.js";
import { Company } from "../models/Company.js";
import { env } from "../config/env.js";
import { stripe } from "../config/stripe.js";
import { badRequest, notFound } from "../utils/httpError.js";
import { invoicePdf } from "../services/invoicePdf.js";
import { pdfData } from "./invoiceController.js";

async function byToken(token) {
  const invoice = await Invoice.findOne({ payToken: token, type: "invoice", status: { $in: ["sent", "paid", "credited"] } });
  if (!invoice) throw notFound("INVOICE_NOT_FOUND", "This link is not valid");
  return invoice;
}

/** GET /api/pay/:token — what the customer sees. */
export async function getPublicInvoice(req, res) {
  const invoice = await byToken(req.valid.params.token);
  const company = await Company.findById(invoice.company);
  const { number, status, issueDate, dueDate, kid, seller, buyer, lines, totals, paidAt, overdue } = invoice.toJSON();
  res.json({
    invoice: { number, status, issueDate, dueDate, kid, seller, buyer: { name: buyer?.name }, lines, totals, paidAt, overdue },
    canPayByCard: status === "sent" && Boolean(company?.stripe?.accountId && company.stripe.chargesEnabled),
  });
}

/** GET /api/pay/:token/pdf */
export async function getPublicInvoicePdf(req, res) {
  const invoice = await byToken(req.valid.params.token);
  const doc = invoicePdf({ ...(await pdfData(invoice, invoice.company)), lang: req.valid.query.lang });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="invoice-${invoice.number}.pdf"`);
  doc.pipe(res);
}

/** POST /api/pay/:token/checkout → { url } to Stripe Checkout. Paid is set by the webhook. */
export async function startCheckout(req, res) {
  const invoice = await byToken(req.valid.params.token);
  if (invoice.status !== "sent") throw badRequest("NOT_PAYABLE", invoice.status === "paid" ? "This invoice is already paid" : "This invoice can't be paid");
  const company = await Company.findById(invoice.company);
  if (!company?.stripe?.accountId || !company.stripe.chargesEnabled) throw badRequest("NO_CARD_PAYMENTS", "This company doesn't take card payments yet");

  const amount = invoice.totals.gross;
  const back = `${env.WEB_URL}/pay/${invoice.payToken}`;
  const metadata = { invoiceId: String(invoice._id), companyId: String(company._id), invoiceNumber: String(invoice.number) };
  const fee = Math.round((amount * env.STRIPE_FEE_PERCENT) / 100);
  const session = await stripe().checkout.sessions.create(
    {
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: "nok", unit_amount: amount, product_data: { name: `Faktura ${invoice.number} – ${invoice.seller.name}` } } }],
      customer_email: invoice.buyer?.email || undefined,
      client_reference_id: String(invoice._id),
      metadata,
      payment_intent_data: { metadata, description: `Faktura ${invoice.number}`, ...(fee > 0 ? { application_fee_amount: fee } : {}) },
      success_url: `${back}?paid=1`,
      cancel_url: back,
    },
    { stripeAccount: company.stripe.accountId },
  );
  invoice.payment = { ...invoice.payment?.toObject?.(), stripeSessionId: session.id };
  await invoice.save();
  res.json({ url: session.url });
}
