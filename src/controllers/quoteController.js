// src/controllers/quoteController.js
// The office's quotes: drafts, sending, the customer's answer (also taken by phone), PDFs.

import { Quote } from "../models/Quote.js";
import { Customer } from "../models/Customer.js";
import { Company } from "../models/Company.js";
import { env } from "../config/env.js";
import { badRequest, notFound } from "../utils/httpError.js";
import { invoiceTotals } from "../utils/money.js";
import { acceptQuote, declineQuote, issueQuote } from "../services/quoteService.js";
import { invoicePdf } from "../services/invoicePdf.js";
import { emailQuote } from "../services/notify.js";

export const quoteUrl = (quote) => `${env.WEB_URL}/quote/${quote.token}`;

async function findQuote(req, id) {
  const quote = await Quote.findOne({ _id: id, company: req.companyId });
  if (!quote) throw notFound("QUOTE_NOT_FOUND", "No such quote");
  return quote;
}
async function findCustomer(req, id) {
  const customer = await Customer.findOne({ _id: id, company: req.companyId });
  if (!customer) throw badRequest("INVALID_CUSTOMER", "No such customer in your company", [{ path: "customer", message: "not found" }]);
  return customer;
}

async function present(quotes) {
  const ids = [...new Set(quotes.map((q) => String(q.customer)))];
  const customers = ids.length ? await Customer.find({ _id: { $in: ids } }) : [];
  const names = new Map(customers.map((c) => [String(c._id), { id: String(c._id), name: c.name, email: c.email }]));
  return quotes.map((q) => {
    const out = q.toJSON();
    delete out.token;
    out.customer = names.get(String(q.customer)) || { id: String(q.customer) };
    if (q.status === "draft") out.totals = invoiceTotals(q.lines);
    else out.url = quoteUrl(q);
    if (q.job) out.job = String(q.job);
    return out;
  });
}

/** GET /api/quotes?status=&customer=&page=&limit= — "expired" means sent and past its date. */
export async function listQuotes(req, res) {
  const { status, customer, page, limit } = req.valid.query;
  const filter = { company: req.companyId };
  if (customer) filter.customer = customer;
  if (status?.length) {
    const plain = status.filter((s) => s !== "expired");
    const or = [];
    if (plain.length) or.push({ status: { $in: plain } });
    if (status.includes("expired")) or.push({ status: "sent", validUntil: { $lt: new Date(new Date().setUTCHours(0, 0, 0, 0)) } });
    filter.$or = or;
  }
  const [quotes, total] = await Promise.all([Quote.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), Quote.countDocuments(filter)]);
  res.json({ quotes: await present(quotes), page, limit, total });
}

/** GET /api/quotes/:id */
export async function getQuote(req, res) {
  const [quote] = await present([await findQuote(req, req.valid.params.id)]);
  res.json({ quote });
}

/** POST /api/quotes */
export async function createQuote(req, res) {
  const data = req.valid.body;
  await findCustomer(req, data.customer);
  const quote = new Quote({ ...data, lines: data.lines ?? [], company: req.companyId, createdBy: req.user._id });
  await quote.save();
  const [out] = await present([quote]);
  res.status(201).json({ quote: out });
}

/** PATCH /api/quotes/:id — drafts only. */
export async function updateQuote(req, res) {
  const quote = await findQuote(req, req.valid.params.id);
  if (quote.status !== "draft") throw badRequest("QUOTE_LOCKED", "A sent quote can't be changed; make a new one");
  Object.assign(quote, req.valid.body);
  await quote.save();
  const [out] = await present([quote]);
  res.json({ quote: out });
}

/** DELETE /api/quotes/:id — drafts only. */
export async function deleteQuote(req, res) {
  const quote = await findQuote(req, req.valid.params.id);
  if (quote.status !== "draft") throw badRequest("QUOTE_LOCKED", "A sent quote can't be deleted");
  await quote.deleteOne();
  res.status(204).end();
}

/** POST /api/quotes/:id/send */
export async function sendQuote(req, res) {
  const quote = await findQuote(req, req.valid.params.id);
  if (quote.status !== "draft") throw badRequest("ALREADY_SENT", "This quote has been sent");
  const [company, customer] = await Promise.all([Company.findById(req.companyId), findCustomer(req, quote.customer)]);
  await issueQuote(quote, { company, customer });
  const { email, to } = req.valid.body;
  const address = email ? (to ?? customer.email) : null;
  quote.email = address ? { to: address, status: "sending", at: new Date() } : { status: "skipped", at: new Date() };
  await quote.save();
  if (address) emailQuote(quote._id, address, { pdfData: quotePdfData, url: quoteUrl });
  const [out] = await present([quote]);
  res.json({ quote: out });
}

/** POST /api/quotes/:id/accept — { name }: the customer said yes by phone or email. */
export async function acceptQuoteRoute(req, res) {
  const quote = await findQuote(req, req.valid.params.id);
  const { job } = await acceptQuote(quote, { name: req.valid.body.name, via: "office", user: req.user });
  const [out] = await present([quote]);
  res.json({ quote: out, job: job.toJSON() });
}

/** POST /api/quotes/:id/decline — { reason? } */
export async function declineQuoteRoute(req, res) {
  const quote = await findQuote(req, req.valid.params.id);
  await declineQuote(quote, { reason: req.valid.body.reason, via: "office" });
  const [out] = await present([quote]);
  res.json({ quote: out });
}

/** The data for the PDF; a draft shows today's details of both parties. */
export async function quotePdfData(quote) {
  let data = quote.toObject();
  if (quote.status === "draft") {
    const [company, customer] = await Promise.all([Company.findById(quote.company), Customer.findById(quote.customer)]);
    data = { ...data, totals: invoiceTotals(quote.lines), seller: { ...company.toObject(), vatRegistered: company.invoiceSettings?.vatRegistered !== false }, buyer: customer?.toObject() ?? {} };
  }
  return { invoice: { ...data, type: "quote" }, acceptUrl: quote.status === "sent" ? quoteUrl(quote) : undefined };
}

/** GET /api/quotes/:id/pdf?lang=nb|en */
export async function getQuotePdf(req, res) {
  const quote = await findQuote(req, req.valid.params.id);
  const doc = invoicePdf({ ...(await quotePdfData(quote)), lang: req.valid.query.lang });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${quote.number ? `quote-${quote.number}` : "quote-draft"}.pdf"`);
  doc.pipe(res);
}
