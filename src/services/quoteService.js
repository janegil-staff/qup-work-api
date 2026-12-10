// src/services/quoteService.js
// Sending quotes, and what happens when the customer answers: an accepted quote becomes a job.

import { Job } from "../models/Job.js";
import { Customer } from "../models/Customer.js";
import { nextNumber } from "../models/Counter.js";
import { badRequest } from "../utils/httpError.js";
import { invoiceTotals } from "../utils/money.js";
import { party } from "./invoiceService.js";

const today = (now = new Date()) => new Date(new Date(now).setUTCHours(0, 0, 0, 0));

/** Gives a draft its number, valid-until date and copies of both parties. */
export async function issueQuote(quote, { company, customer, now = new Date() }) {
  if (!quote.lines.length) throw badRequest("NO_LINES", "Add at least one line");
  const totals = invoiceTotals(quote.lines);
  if (totals.gross <= 0) throw badRequest("NOTHING_TO_PAY", "The total must be above zero");
  const issueDate = today(now);
  quote.number = await nextNumber(company._id, "quote");
  quote.issueDate = issueDate;
  quote.validUntil = new Date(issueDate.getTime() + quote.validDays * 86_400_000);
  quote.totals = totals;
  quote.seller = party(company, { vatRegistered: company.invoiceSettings?.vatRegistered !== false });
  quote.buyer = party(customer);
  quote.status = "sent";
  quote.sentAt = now;
  await quote.save();
  return quote;
}

/** Why the quote can't be answered now, or nothing. */
function checkOpen(quote, now) {
  if (quote.status === "accepted" || quote.status === "declined") throw badRequest("ALREADY_ANSWERED", `This quote has been ${quote.status}`);
  if (quote.status !== "sent") throw badRequest("NOT_SENT", "This quote has not been sent");
  if (quote.validUntil < today(now)) throw badRequest("QUOTE_EXPIRED", "This quote is no longer valid");
}

/** The customer says yes (by the link, or by phone to the office): the quote becomes a draft job. */
export async function acceptQuote(quote, { name, via, user, now = new Date() }) {
  checkOpen(quote, now);
  const customer = await Customer.findOne({ _id: quote.customer, company: quote.company });
  const by = user?._id ?? quote.createdBy;
  const job = new Job({
    company: quote.company,
    number: await nextNumber(quote.company, "job"),
    title: quote.title,
    description: quote.description,
    customer: quote.customer,
    address: customer?.address?.toObject?.() ?? {},
    status: "draft",
    createdBy: by,
    history: [{ status: "draft", at: now, by, note: `From quote ${quote.number}` }],
  });
  await job.save();
  quote.status = "accepted";
  quote.acceptedAt = now;
  quote.acceptedBy = name;
  quote.answeredVia = via;
  quote.job = job._id;
  await quote.save();
  return { quote, job };
}

/** The customer says no. */
export async function declineQuote(quote, { reason, via, now = new Date() }) {
  checkOpen(quote, now);
  quote.status = "declined";
  quote.declinedAt = now;
  quote.declineReason = reason;
  quote.answeredVia = via;
  await quote.save();
  return quote;
}
