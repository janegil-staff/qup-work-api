// src/controllers/invoiceController.js
// The office's invoices: drafts from finished jobs, sending, credit notes, payments and PDFs.

import { Invoice } from "../models/Invoice.js";
import { Customer } from "../models/Customer.js";
import { Company } from "../models/Company.js";
import { Quote } from "../models/Quote.js";
import { env } from "../config/env.js";
import { badRequest, notFound } from "../utils/httpError.js";
import { invoiceTotals } from "../utils/money.js";
import { creditInvoice, issueInvoice, jobsToInvoice, linesFromJobs } from "../services/invoiceService.js";
import { invoicePdf } from "../services/invoicePdf.js";
import { emailInvoice } from "../services/notify.js";

const payUrl = (inv) => `${env.WEB_URL}/pay/${inv.payToken}`;
const canPayByCard = (company) => Boolean(company?.stripe?.accountId && company.stripe.chargesEnabled);

async function findInvoice(req, id) {
  const invoice = await Invoice.findOne({ _id: id, company: req.companyId });
  if (!invoice) throw notFound("INVOICE_NOT_FOUND", "No such invoice");
  return invoice;
}
async function findCompany(req) {
  const company = await Company.findById(req.companyId);
  if (!company) throw notFound("COMPANY_NOT_FOUND", "Company not found");
  return company;
}
async function findCustomer(req, id) {
  const customer = await Customer.findOne({ _id: id, company: req.companyId });
  if (!customer) throw badRequest("INVALID_CUSTOMER", "No such customer in your company", [{ path: "customer", message: "not found" }]);
  return customer;
}

/** The invoice as JSON, with the customer's name, live totals for drafts, and the pay link once sent. */
async function present(invoices) {
  const ids = [...new Set(invoices.map((i) => String(i.customer)))];
  const customers = ids.length ? await Customer.find({ _id: { $in: ids } }) : [];
  const names = new Map(customers.map((c) => [String(c._id), { id: String(c._id), name: c.name, email: c.email }]));
  return invoices.map((inv) => {
    const out = inv.toJSON();
    delete out.payToken;
    out.customer = names.get(String(inv.customer)) || { id: String(inv.customer) };
    if (inv.status === "draft") out.totals = invoiceTotals(inv.lines);
    if (inv.type === "invoice" && inv.status !== "draft") out.payUrl = payUrl(inv);
    return out;
  });
}

/** GET /api/invoices?status=&type=&customer=&page=&limit= — status "overdue" means sent and past due. */
export async function listInvoices(req, res) {
  const { status, type, customer, page, limit } = req.valid.query;
  const filter = { company: req.companyId };
  if (type) filter.type = type;
  if (customer) filter.customer = customer;
  if (status?.length) {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const plain = status.filter((s) => s !== "overdue");
    const or = [];
    if (plain.length) or.push({ status: { $in: plain } });
    if (status.includes("overdue")) or.push({ type: "invoice", status: "sent", dueDate: { $lt: today } });
    filter.$or = or;
  }
  const [invoices, total] = await Promise.all([
    Invoice.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Invoice.countDocuments(filter),
  ]);
  res.json({ invoices: await present(invoices), page, limit, total });
}

/** GET /api/invoices/:id */
export async function getInvoice(req, res) {
  const [invoice] = await present([await findInvoice(req, req.valid.params.id)]);
  res.json({ invoice });
}

/** The lines of an accepted quote for this customer that is not on another open invoice. */
async function quoteLines(req, quoteId, customerId) {
  const quote = await Quote.findOne({ _id: quoteId, company: req.companyId });
  if (!quote || String(quote.customer) !== String(customerId)) {
    throw badRequest("INVALID_QUOTE", "No such quote for this customer", [{ path: "quote", message: "not found" }]);
  }
  if (quote.status !== "accepted") throw badRequest("QUOTE_NOT_ACCEPTED", "Only an accepted quote can be invoiced");
  if (await Invoice.exists({ company: req.companyId, type: "invoice", status: { $in: ["draft", "sent", "paid"] }, quote: quote._id })) {
    throw badRequest("ALREADY_INVOICED", "This quote is already on another invoice");
  }
  return quote.lines.map((l) => l.toObject());
}

/**
 * POST /api/invoices — a draft: from finished jobs (their hours and materials), from an accepted
 * quote (its lines, for a fixed price; jobs given are then only linked), and/or your own lines.
 */
export async function createInvoice(req, res) {
  const { customer: customerId, jobs: jobIds = [], quote, lines = [], note, dueDays } = req.valid.body;
  await findCustomer(req, customerId);
  const company = await findCompany(req);
  const jobs = jobIds.length ? await jobsToInvoice(req.companyId, customerId, jobIds) : [];
  const fromWork = quote ? await quoteLines(req, quote, customerId) : await linesFromJobs(jobs, company);
  const invoice = new Invoice({
    company: req.companyId,
    customer: customerId,
    jobs: jobs.map((j) => j._id),
    quote,
    lines: [...fromWork, ...lines],
    note,
    dueDays,
    createdBy: req.user._id,
  });
  await invoice.save();
  const [out] = await present([invoice]);
  res.status(201).json({ invoice: out });
}

/** PATCH /api/invoices/:id — drafts only: lines, note, days to pay. */
export async function updateInvoice(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  if (invoice.status !== "draft") throw badRequest("INVOICE_LOCKED", "A sent invoice can't be changed; credit it instead");
  Object.assign(invoice, req.valid.body);
  await invoice.save();
  const [out] = await present([invoice]);
  res.json({ invoice: out });
}

/** DELETE /api/invoices/:id — drafts only. */
export async function deleteInvoice(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  if (invoice.status !== "draft") throw badRequest("INVOICE_LOCKED", "A sent invoice can't be deleted; credit it instead");
  await invoice.deleteOne();
  res.status(204).end();
}

/**
 * Starts emailing an invoice, reminder or credit note to `to` in the background, and notes it
 * on the invoice: status "sending", then "sent" or "failed"; "skipped" without an address.
 */
async function startEmail(invoice, to, kind) {
  invoice.email = to ? { to, status: "sending", at: new Date() } : { status: "skipped", at: new Date() };
  await invoice.save();
  if (to) emailInvoice(invoice._id, to, kind, { pdfData: (inv) => pdfData(inv, inv.company) });
}

/** POST /api/invoices/:id/send — { email?, to? }: number, KID and due date; then emailed to the customer with the PDF. */
export async function sendInvoice(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  if (invoice.status !== "draft") throw badRequest("ALREADY_SENT", "This invoice has been sent");
  const [company, customer] = await Promise.all([findCompany(req), findCustomer(req, invoice.customer)]);
  await issueInvoice(invoice, { company, customer, user: req.user });
  const { email, to } = req.valid.body;
  await startEmail(invoice, email ? (to ?? customer.email) : null, "invoice");
  const [out] = await present([invoice]);
  res.json({ invoice: out });
}

/** POST /api/invoices/:id/remind — { to? }: emails a reminder for a sent, unpaid invoice. */
export async function remindInvoice(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  if (invoice.type !== "invoice" || invoice.status !== "sent") throw badRequest("CANNOT_REMIND", "Only sent, unpaid invoices get reminders");
  const customer = await Customer.findById(invoice.customer);
  const to = req.valid.body.to ?? customer?.email ?? invoice.buyer?.email;
  if (!to) throw badRequest("NO_EMAIL", "The customer has no email address; give one with `to`");
  invoice.reminders.push({ at: new Date(), to });
  await startEmail(invoice, to, "reminder");
  const [out] = await present([invoice]);
  res.json({ invoice: out });
}

/** POST /api/invoices/:id/credit — { reason } → a credit note for the whole invoice. */
export async function creditInvoiceRoute(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  if (invoice.type !== "invoice" || !["sent", "paid"].includes(invoice.status)) {
    throw badRequest("CANNOT_CREDIT", "Only sent or paid invoices can be credited");
  }
  const { reason, email, to } = req.valid.body;
  const credit = await creditInvoice(invoice, { reason, user: req.user });
  const customer = await Customer.findById(invoice.customer);
  await startEmail(credit, email ? (to ?? customer?.email ?? null) : null, "credit");
  const [inv, note] = await present([invoice, credit]);
  res.status(201).json({ invoice: inv, credit: note });
}

/** POST /api/invoices/:id/paid — { method: bank|other, paidAt? }: a payment that came outside Stripe. */
export async function markPaid(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  if (invoice.type !== "invoice" || invoice.status !== "sent") throw badRequest("CANNOT_MARK_PAID", "Only sent, unpaid invoices can be marked as paid");
  const { method, paidAt } = req.valid.body;
  invoice.status = "paid";
  invoice.paidAt = paidAt ?? new Date();
  invoice.payment = { method, amount: invoice.totals.gross };
  await invoice.save();
  const [out] = await present([invoice]);
  res.json({ invoice: out });
}

/** The data for the PDF; a draft is shown with today's details of both parties. */
export async function pdfData(invoice, companyId) {
  const company = await Company.findById(companyId);
  let data = invoice.toObject();
  if (invoice.status === "draft") {
    const customer = await Customer.findById(invoice.customer);
    data = {
      ...data,
      totals: invoiceTotals(invoice.lines),
      seller: { ...company.toObject(), bankAccount: company.invoiceSettings?.bankAccount, vatRegistered: company.invoiceSettings?.vatRegistered !== false },
      buyer: customer?.toObject() ?? {},
    };
  }
  const original = invoice.creditFor ? await Invoice.findById(invoice.creditFor) : null;
  return {
    invoice: data,
    creditForNumber: original?.number,
    payUrl: invoice.type === "invoice" && invoice.status === "sent" && canPayByCard(company) ? payUrl(invoice) : undefined,
  };
}

/** GET /api/invoices/:id/pdf?lang=nb|en */
export async function getInvoicePdf(req, res) {
  const invoice = await findInvoice(req, req.valid.params.id);
  const doc = invoicePdf({ ...(await pdfData(invoice, req.companyId)), lang: req.valid.query.lang });
  const name = invoice.number ? `${invoice.type === "credit" ? "credit-note" : "invoice"}-${invoice.number}` : "invoice-draft";
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${name}.pdf"`);
  doc.pipe(res);
}
