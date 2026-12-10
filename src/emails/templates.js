// src/emails/templates.js
// Every email Qup Work sends, in Norwegian and English. Each returns { subject, html, text }.

import { layout } from "./layout.js";
import { formatMoney } from "../utils/money.js";
import { formatBankAccount } from "../utils/payments.js";

const FOOTER = { nb: "Sendt med Qup Work", en: "Sent with Qup Work" };
const lang = (l) => (l === "en" ? "en" : "nb");
const day = (d, l) => (d ? new Intl.DateTimeFormat(l === "en" ? "en-GB" : "nb-NO", { timeZone: "Europe/Oslo", dateStyle: "short" }).format(new Date(d)) : "");
const kr = (ore, l) => (l === "en" ? `NOK ${formatMoney(ore, "en")}` : `${formatMoney(ore)} kr`);
const hello = (name, l) => (name ? (l === "en" ? `Hi ${name},` : `Hei ${name},`) : l === "en" ? "Hello," : "Hei,");

function build(l, subject, parts) {
  return { subject, ...layout({ ...parts, footer: FOOTER[l] }) };
}

/** To the customer: the invoice, with the PDF attached. */
export function invoiceEmail({ invoice, payUrl, language }) {
  const l = lang(language);
  const s = invoice.seller;
  const facts =
    l === "en"
      ? [["Invoice", String(invoice.number)], ["Amount due", kr(invoice.totals.gross, l)], ["Due date", day(invoice.dueDate, l)], ["Account", formatBankAccount(s.bankAccount)], invoice.kid ? ["KID", invoice.kid] : ["Reference", `Invoice ${invoice.number}`]]
      : [["Faktura", String(invoice.number)], ["Å betale", kr(invoice.totals.gross, l)], ["Forfall", day(invoice.dueDate, l)], ["Konto", formatBankAccount(s.bankAccount)], invoice.kid ? ["KID", invoice.kid] : ["Merk med", `Faktura ${invoice.number}`]];
  return build(l, l === "en" ? `Invoice ${invoice.number} from ${s.name}` : `Faktura ${invoice.number} fra ${s.name}`, {
    sender: s.name,
    heading: l === "en" ? `Invoice ${invoice.number}` : `Faktura ${invoice.number}`,
    paragraphs: [hello(invoice.buyer?.name, l), l === "en" ? "Here is your invoice. The PDF is attached." : "Her er fakturaen din. PDF-en ligger vedlagt."],
    facts,
    button: payUrl ? { label: l === "en" ? "Pay by card" : "Betal med kort", url: payUrl } : undefined,
  });
}

/** To the customer: a reminder for an unpaid invoice. */
export function reminderEmail({ invoice, payUrl, language }) {
  const l = lang(language);
  const s = invoice.seller;
  return build(l, l === "en" ? `Reminder: invoice ${invoice.number} from ${s.name}` : `Påminnelse: faktura ${invoice.number} fra ${s.name}`, {
    sender: s.name,
    heading: l === "en" ? `Reminder: invoice ${invoice.number}` : `Påminnelse: faktura ${invoice.number}`,
    paragraphs: [
      hello(invoice.buyer?.name, l),
      l === "en"
        ? `We can't see a payment for invoice ${invoice.number}, which was due ${day(invoice.dueDate, l)}. If you have just paid, please disregard this email.`
        : `Vi kan ikke se at faktura ${invoice.number} med forfall ${day(invoice.dueDate, l)} er betalt. Har du nettopp betalt, kan du se bort fra denne e-posten.`,
    ],
    facts:
      l === "en"
        ? [["Amount due", kr(invoice.totals.gross, l)], ["Account", formatBankAccount(s.bankAccount)], invoice.kid ? ["KID", invoice.kid] : ["Reference", `Invoice ${invoice.number}`]]
        : [["Å betale", kr(invoice.totals.gross, l)], ["Konto", formatBankAccount(s.bankAccount)], invoice.kid ? ["KID", invoice.kid] : ["Merk med", `Faktura ${invoice.number}`]],
    button: payUrl ? { label: l === "en" ? "Pay by card" : "Betal med kort", url: payUrl } : undefined,
  });
}

/** To the customer: a credit note. */
export function creditEmail({ credit, invoiceNumber, language }) {
  const l = lang(language);
  const s = credit.seller;
  return build(l, l === "en" ? `Credit note ${credit.number} from ${s.name}` : `Kreditnota ${credit.number} fra ${s.name}`, {
    sender: s.name,
    heading: l === "en" ? `Credit note ${credit.number}` : `Kreditnota ${credit.number}`,
    paragraphs: [
      hello(credit.buyer?.name, l),
      l === "en"
        ? `Invoice ${invoiceNumber} has been credited, so you don't need to pay it. The credit note is attached.`
        : `Faktura ${invoiceNumber} er kreditert, så du skal ikke betale den. Kreditnotaen ligger vedlagt.`,
      ...(credit.reason ? [(l === "en" ? "Reason: " : "Årsak: ") + credit.reason] : []),
    ],
  });
}

/** To the customer: a quote, with the PDF attached and a link to answer. */
export function quoteEmail({ quote, url, language }) {
  const l = lang(language);
  const s = quote.seller;
  return build(l, l === "en" ? `Quote ${quote.number} from ${s.name}: ${quote.title}` : `Tilbud ${quote.number} fra ${s.name}: ${quote.title}`, {
    sender: s.name,
    heading: quote.title,
    paragraphs: [
      hello(quote.buyer?.name, l),
      l === "en" ? "Thank you for your enquiry. Here is our quote; the PDF is attached." : "Takk for forespørselen. Her er tilbudet vårt; PDF-en ligger vedlagt.",
    ],
    facts:
      l === "en"
        ? [["Quote", String(quote.number)], ["Total", kr(quote.totals.gross, l)], ["Valid until", day(quote.validUntil, l)]]
        : [["Tilbud", String(quote.number)], ["Totalt", kr(quote.totals.gross, l)], ["Gyldig til", day(quote.validUntil, l)]],
    button: { label: l === "en" ? "See and answer the quote" : "Se og svar på tilbudet", url },
  });
}

/** To the customer: the job report. */
export function reportEmail({ company, job, customerName, language }) {
  const l = lang(language);
  return build(l, l === "en" ? `Job report #${job.number}: ${job.title}` : `Arbeidsrapport #${job.number}: ${job.title}`, {
    sender: company.name,
    heading: l === "en" ? `Job report #${job.number}` : `Arbeidsrapport #${job.number}`,
    paragraphs: [
      hello(customerName, l),
      l === "en" ? `Here is the report for "${job.title}". The PDF is attached.` : `Her er rapporten for «${job.title}». PDF-en ligger vedlagt.`,
    ],
  });
}

/** To a new colleague: the invite. */
export function inviteEmail({ company, inviter, name, url, days, language }) {
  const l = lang(language);
  return build(l, l === "en" ? `${inviter} invited you to ${company} on Qup Work` : `${inviter} har invitert deg til ${company} i Qup Work`, {
    sender: company,
    heading: l === "en" ? `Join ${company}` : `Bli med i ${company}`,
    paragraphs: [
      hello(name, l),
      l === "en"
        ? `${inviter} has invited you to ${company} on Qup Work, where you get your jobs, log hours and write reports. Choose a password to get started.`
        : `${inviter} har invitert deg til ${company} i Qup Work, der du får jobbene dine, fører timer og skriver rapporter. Velg et passord for å komme i gang.`,
      l === "en" ? `The link works for ${days} days.` : `Lenken virker i ${days} dager.`,
    ],
    button: { label: l === "en" ? "Accept the invite" : "Godta invitasjonen", url },
  });
}

/** To the office: the customer answered a quote. */
export function quoteAnsweredEmail({ quote, jobNumber, url, language }) {
  const l = lang(language);
  const accepted = quote.status === "accepted";
  const subject = accepted
    ? l === "en" ? `Quote ${quote.number} accepted: ${quote.title}` : `Tilbud ${quote.number} godtatt: ${quote.title}`
    : l === "en" ? `Quote ${quote.number} declined: ${quote.title}` : `Tilbud ${quote.number} avslått: ${quote.title}`;
  const paragraphs = accepted
    ? [l === "en" ? `${quote.acceptedBy} accepted the quote. Job #${jobNumber} has been made as a draft; give it a time and people.` : `${quote.acceptedBy} godtok tilbudet. Jobb #${jobNumber} er laget som utkast; gi den tid og folk.`]
    : [l === "en" ? `${quote.buyer?.name ?? "The customer"} declined the quote.` : `${quote.buyer?.name ?? "Kunden"} avslo tilbudet.`, ...(quote.declineReason ? [(l === "en" ? "Reason: " : "Årsak: ") + quote.declineReason] : [])];
  return build(l, subject, { sender: quote.seller?.name ?? "Qup Work", heading: subject, paragraphs, button: url ? { label: l === "en" ? "Open in Qup Work" : "Åpne i Qup Work", url } : undefined });
}

/** To the office: a customer paid by card. */
export function invoicePaidEmail({ invoice, url, language }) {
  const l = lang(language);
  const subject = l === "en" ? `Invoice ${invoice.number} paid` : `Faktura ${invoice.number} er betalt`;
  return build(l, subject, {
    sender: invoice.seller?.name ?? "Qup Work",
    heading: subject,
    paragraphs: [
      l === "en"
        ? `${invoice.buyer?.name} paid ${kr(invoice.payment.amount, l)} by card. The money comes to the company's Stripe account.`
        : `${invoice.buyer?.name} betalte ${kr(invoice.payment.amount, l)} med kort. Pengene kommer til bedriftens Stripe-konto.`,
    ],
    button: url ? { label: l === "en" ? "Open in Qup Work" : "Åpne i Qup Work", url } : undefined,
  });
}
