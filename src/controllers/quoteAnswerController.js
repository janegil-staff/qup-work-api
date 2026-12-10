// src/controllers/quoteAnswerController.js
// The customer's side of a quote, without signing in: see it, get the PDF, accept or decline.

import { Quote } from "../models/Quote.js";
import { notFound } from "../utils/httpError.js";
import { acceptQuote, declineQuote } from "../services/quoteService.js";
import { invoicePdf } from "../services/invoicePdf.js";
import { quoteAnswered } from "../services/notify.js";
import { quotePdfData } from "./quoteController.js";

async function byToken(token) {
  const quote = await Quote.findOne({ token, status: { $in: ["sent", "accepted", "declined"] } });
  if (!quote) throw notFound("QUOTE_NOT_FOUND", "This link is not valid");
  return quote;
}

const view = (quote) => {
  const { number, status, title, description, issueDate, validUntil, seller, buyer, lines, totals, acceptedAt, acceptedBy, declinedAt, expired } = quote.toJSON();
  return { number, status, title, description, issueDate, validUntil, seller, buyer: { name: buyer?.name }, lines, totals, acceptedAt, acceptedBy, declinedAt, expired };
};

/** GET /api/quote/:token */
export async function getPublicQuote(req, res) {
  res.json({ quote: view(await byToken(req.valid.params.token)) });
}

/** GET /api/quote/:token/pdf */
export async function getPublicQuotePdf(req, res) {
  const quote = await byToken(req.valid.params.token);
  const doc = invoicePdf({ ...(await quotePdfData(quote)), lang: req.valid.query.lang });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="quote-${quote.number}.pdf"`);
  doc.pipe(res);
}

/** POST /api/quote/:token/accept — { name } */
export async function acceptByLink(req, res) {
  const quote = await byToken(req.valid.params.token);
  const { job } = await acceptQuote(quote, { name: req.valid.body.name, via: "link" });
  quoteAnswered(quote, job.number);
  res.json({ quote: view(quote) });
}

/** POST /api/quote/:token/decline — { reason? } */
export async function declineByLink(req, res) {
  const quote = await byToken(req.valid.params.token);
  await declineQuote(quote, { reason: req.valid.body.reason, via: "link" });
  quoteAnswered(quote);
  res.json({ quote: view(quote) });
}
