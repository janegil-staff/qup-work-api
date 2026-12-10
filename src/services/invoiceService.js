// src/services/invoiceService.js
// Turning finished jobs into invoice lines, and the rules for sending and crediting.

import { Invoice } from "../models/Invoice.js";
import { Job } from "../models/Job.js";
import { nextNumber } from "../models/Counter.js";
import { buildWorkspace } from "./workspaceService.js";
import { badRequest } from "../utils/httpError.js";
import { invoiceTotals } from "../utils/money.js";
import { kidFor } from "../utils/payments.js";

const OPEN = ["draft", "sent", "paid"];

/** Finished jobs for this customer that are not on another open invoice. */
export async function jobsToInvoice(companyId, customerId, jobIds, exceptInvoice) {
  const ids = [...new Set(jobIds.map(String))];
  const jobs = await Job.find({ _id: { $in: ids }, company: companyId });
  if (jobs.length !== ids.length) throw badRequest("INVALID_JOB", "No such job in your company", [{ path: "jobs", message: "not found" }]);
  const problems = jobs.flatMap((j) => [
    ...(String(j.customer) !== String(customerId) ? [{ path: "jobs", message: `#${j.number} is for another customer` }] : []),
    ...(j.status !== "done" ? [{ path: "jobs", message: `#${j.number} is not done` }] : []),
  ]);
  if (problems.length) throw badRequest("JOBS_NOT_READY", "Only finished jobs for this customer can be invoiced", problems);
  const taken = await Invoice.find({ company: companyId, type: "invoice", status: { $in: OPEN }, jobs: { $in: ids }, ...(exceptInvoice ? { _id: { $ne: exceptInvoice } } : {}) });
  if (taken.length) throw badRequest("ALREADY_INVOICED", "A job is already on another invoice", taken.map((i) => ({ path: "jobs", message: `on invoice ${i.number ?? "(draft)"}` })));
  return jobs.sort((a, b) => a.number - b.number);
}

/** Draft lines for jobs: the hours at the company's hourly rate, then the materials (price to fill in). */
export async function linesFromJobs(jobs, company) {
  const rate = company.invoiceSettings?.hourlyRate ?? 0;
  const vatRate = company.invoiceSettings?.vatRegistered === false ? 0 : 25;
  const lines = [];
  for (const job of jobs) {
    const ws = await buildWorkspace(job, company._id);
    if (ws.hours.totalMinutes > 0) {
      lines.push({ description: `Arbeid #${job.number} ${job.title}`, quantity: Math.round((ws.hours.totalMinutes / 60) * 100) / 100, unit: "t", unitPrice: rate, vatRate, job: job._id });
    }
    for (const m of ws.materials) {
      if (!m.name || !(m.quantity > 0)) continue;
      lines.push({ description: m.name, quantity: Math.round(m.quantity * 100) / 100, unit: m.unit || "stk", unitPrice: 0, vatRate, job: job._id });
    }
  }
  return lines;
}

/** A copy of a company's or customer's details, kept on a sent invoice or quote. */
export const party = (p, extra = {}) => ({
  name: p.name,
  orgNumber: p.orgNumber || undefined,
  email: p.email || undefined,
  phone: p.phone || undefined,
  address: { street: p.address?.street, postalCode: p.address?.postalCode, city: p.address?.city },
  ...extra,
});

/** Issues a draft: number, KID, dates and copies of both parties. Its jobs become invoiced. */
export async function issueInvoice(invoice, { company, customer, user, now = new Date() }) {
  if (!invoice.lines.length) throw badRequest("NO_LINES", "Add at least one line");
  if (invoice.lines.some((l) => !l.unitPrice && l.quantity)) throw badRequest("MISSING_PRICE", "Every line needs a price");
  const totals = invoiceTotals(invoice.lines);
  if (totals.gross <= 0) throw badRequest("NOTHING_TO_PAY", "The total must be above zero");
  const bankAccount = company.invoiceSettings?.bankAccount;
  if (!bankAccount) throw badRequest("NO_BANK_ACCOUNT", "Add the company's bank account under invoice settings first");
  // check the jobs again: one may have been put on another invoice since the draft was made
  const jobs = invoice.jobs.length ? await jobsToInvoice(company._id, invoice.customer, invoice.jobs, invoice._id) : [];

  const issueDate = new Date(now);
  issueDate.setUTCHours(0, 0, 0, 0);
  const days = invoice.dueDays ?? company.invoiceSettings?.paymentTermsDays ?? 14;
  invoice.number = await nextNumber(company._id, "invoice");
  invoice.kid = company.invoiceSettings?.useKid ? kidFor(invoice.number) : undefined;
  invoice.issueDate = issueDate;
  invoice.dueDate = new Date(issueDate.getTime() + days * 86_400_000);
  invoice.totals = totals;
  invoice.seller = party(company, { bankAccount, vatRegistered: company.invoiceSettings?.vatRegistered !== false });
  invoice.buyer = party(customer);
  invoice.status = "sent";
  invoice.sentAt = now;
  await invoice.save();

  for (const job of jobs) {
    job.status = "invoiced";
    job.history.push({ status: "invoiced", at: now, by: user._id, note: `Invoice ${invoice.number}` });
    await job.save();
  }
  return invoice;
}

/** A credit note that cancels a sent (unpaid or paid) invoice; its jobs go back to done. */
export async function creditInvoice(invoice, { reason, user, now = new Date() }) {
  const issueDate = new Date(now);
  issueDate.setUTCHours(0, 0, 0, 0);
  const lines = invoice.lines.map((l) => ({ ...l.toObject(), quantity: -l.quantity }));
  const credit = new Invoice({
    company: invoice.company,
    type: "credit",
    status: "sent",
    customer: invoice.customer,
    jobs: invoice.jobs,
    lines,
    note: invoice.note,
    issueDate,
    dueDate: issueDate,
    seller: invoice.seller,
    buyer: invoice.buyer,
    totals: invoiceTotals(lines),
    creditFor: invoice._id,
    reason,
    sentAt: now,
    createdBy: user._id,
    number: await nextNumber(invoice.company, "invoice"),
  });
  await credit.save();
  invoice.status = "credited";
  invoice.creditedBy = credit._id;
  await invoice.save();

  const jobs = invoice.jobs.length ? await Job.find({ _id: { $in: invoice.jobs }, company: invoice.company }) : [];
  for (const job of jobs.filter((j) => j.status === "invoiced")) {
    job.status = "done";
    job.history.push({ status: "done", at: now, by: user._id, note: `Credited by ${credit.number}` });
    await job.save();
  }
  return credit;
}
