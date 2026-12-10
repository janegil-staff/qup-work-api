// src/services/notify.js
// Who hears about what. Everything here runs in the background (after the answer has gone
// out); emails to customers record whether they went in the document's `email` field.
//
//   to customers (email):   invoices, reminders, credit notes, quotes, job reports
//   to colleagues (email):  invites
//   to workers (push):      a job for you, a new time, a cancelled job
//   to the office (push + email): a job is done, a quote was answered, an invoice was paid

import { Invoice } from "../models/Invoice.js";
import { Quote } from "../models/Quote.js";
import { Customer } from "../models/Customer.js";
import { Company } from "../models/Company.js";
import { User } from "../models/User.js";
import { env } from "../config/env.js";
import { later } from "../utils/background.js";
import { formatMoney } from "../utils/money.js";
import { sendMail, fromName } from "./mailer.js";
import { pushTo } from "./push.js";
import { pdfBuffer } from "./pdfBuffer.js";
import { invoicePdf } from "./invoicePdf.js";
import { jobReport } from "./jobReport.js";
import { buildWorkspace } from "./workspaceService.js";
import * as mails from "../emails/templates.js";

/** "06.01 kl. 08:00" (nb) or "06/01 08:00" (en), in Norwegian time. */
function when(d, l) {
  if (!d) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(d))
      .map((p) => [p.type, p.value]),
  );
  return l === "en" ? `${parts.day}/${parts.month} ${parts.hour}:${parts.minute}` : `${parts.day}.${parts.month} kl. ${parts.hour}:${parts.minute}`;
}
const place = (a) => [a?.street, a?.city].filter(Boolean).join(", ");
const others = (ids, actorId) => ids.map(String).filter((id) => id !== String(actorId ?? ""));

// ── Push to workers ──

const PUSH = {
  assigned: {
    nb: (j) => ({ title: `Ny jobb #${j.number}`, body: [j.title, when(j.scheduledStart, "nb"), place(j.address)].filter(Boolean).join(" · ") }),
    en: (j) => ({ title: `New job #${j.number}`, body: [j.title, when(j.scheduledStart, "en"), place(j.address)].filter(Boolean).join(" · ") }),
  },
  rescheduled: {
    nb: (j) => ({ title: `Ny tid for #${j.number}`, body: `${j.title} · ${j.scheduledStart ? when(j.scheduledStart, "nb") : "uten tid nå"}` }),
    en: (j) => ({ title: `New time for #${j.number}`, body: `${j.title} · ${j.scheduledStart ? when(j.scheduledStart, "en") : "no time now"}` }),
  },
  cancelled: {
    nb: (j) => ({ title: `Avlyst: #${j.number}`, body: [j.title, j.cancelReason].filter(Boolean).join(" · ") }),
    en: (j) => ({ title: `Cancelled: #${j.number}`, body: [j.title, j.cancelReason].filter(Boolean).join(" · ") }),
  },
  done: {
    nb: (j, who) => ({ title: `Ferdig: #${j.number}`, body: `${who} har fullført ${j.title}` }),
    en: (j, who) => ({ title: `Done: #${j.number}`, body: `${who} finished ${j.title}` }),
  },
};

const jobPush = (kind, job, userIds, extra) =>
  later(`push ${kind} #${job.number}`, () =>
    pushTo(userIds, (u) => ({ ...PUSH[kind][u.language === "en" ? "en" : "nb"](job, extra), data: { type: "job", jobId: String(job._id) } })),
  );

/** People newly put on a job. */
export const jobAssigned = (job, userIds, actorId) => others(userIds, actorId).length && jobPush("assigned", job, others(userIds, actorId));
/** The people on a job, when its time changed. */
export const jobRescheduled = (job, userIds, actorId) => others(userIds, actorId).length && jobPush("rescheduled", job, others(userIds, actorId));
/** The people on a job, when it is cancelled. */
export const jobCancelled = (job, actorId) => others(job.assignees, actorId).length && jobPush("cancelled", job, others(job.assignees, actorId));
/** Whoever made the job, when a worker finishes it. */
export const jobDone = (job, actor) => job.createdBy && others([job.createdBy], actor._id).length && jobPush("done", job, [job.createdBy], actor.name);

// ── To the office ──

async function toCreator(createdBy, build) {
  if (!createdBy) return;
  const user = await User.findOne({ _id: createdBy, status: "active" });
  if (!user) return;
  const { push, mail } = build(user.language === "en" ? "en" : "nb");
  await Promise.all([pushTo([user._id], () => push), sendMail({ to: user.email, ...mail })]);
}

/** The customer accepted or declined a quote by its link. */
export const quoteAnswered = (quote, jobNumber) =>
  later(`quote ${quote.number} answered`, () =>
    toCreator(quote.createdBy, (l) => {
      const mail = mails.quoteAnsweredEmail({ quote, jobNumber, url: `${env.WEB_URL}/quotes/${quote._id}`, language: l });
      return { mail, push: { title: mail.subject, body: quote.status === "accepted" ? (l === "en" ? `New job #${jobNumber}` : `Ny jobb #${jobNumber}`) : (quote.declineReason ?? ""), data: { type: "quote", quoteId: String(quote._id) } } };
    }),
  );

/** A customer paid an invoice by card. */
export const invoicePaid = (invoice) =>
  later(`invoice ${invoice.number} paid`, () =>
    toCreator(invoice.createdBy, (l) => {
      const mail = mails.invoicePaidEmail({ invoice, url: `${env.WEB_URL}/invoices/${invoice._id}`, language: l });
      const amount = l === "en" ? `NOK ${formatMoney(invoice.payment.amount, "en")}` : `${formatMoney(invoice.payment.amount)} kr`;
      return { mail, push: { title: mail.subject, body: `${amount} · ${invoice.buyer?.name ?? ""}`, data: { type: "invoice", invoiceId: String(invoice._id) } } };
    }),
  );

// ── Emails to customers ──

/** Sends, then records in the document's `email` field whether it went. */
async function deliver(Model, id, to, mail) {
  try {
    await sendMail({ to, ...mail });
    await Model.updateOne({ _id: id }, { $set: { email: { to, status: "sent", at: new Date() } } });
  } catch (err) {
    await Model.updateOne({ _id: id }, { $set: { email: { to, status: "failed", at: new Date(), error: String(err?.message ?? err).slice(0, 300) } } });
    throw err;
  }
}

async function customerLanguage(customerId) {
  const customer = await Customer.findById(customerId);
  return customer?.language === "en" ? "en" : "nb";
}
async function replyTo(companyId) {
  const company = await Company.findById(companyId);
  return company?.email || undefined;
}

/**
 * Emails a sent invoice (kind "invoice"), a reminder ("reminder") or a credit note ("credit") with its PDF.
 * @param {{ pdfData: (invoice) => Promise<object> }} helpers to build the PDF the same way as the download
 */
export const emailInvoice = (invoiceId, to, kind, { pdfData }) =>
  later(`email ${kind} ${invoiceId}`, async () => {
    const invoice = await Invoice.findById(invoiceId);
    const language = await customerLanguage(invoice.customer);
    const data = await pdfData(invoice);
    const pdf = await pdfBuffer(invoicePdf({ ...data, lang: language }));
    const original = invoice.creditFor ? await Invoice.findById(invoice.creditFor) : null;
    const mail =
      kind === "credit"
        ? mails.creditEmail({ credit: invoice, invoiceNumber: original?.number, language })
        : kind === "reminder"
          ? mails.reminderEmail({ invoice, payUrl: data.payUrl, language })
          : mails.invoiceEmail({ invoice, payUrl: data.payUrl, language });
    const name = `${kind === "credit" ? (language === "en" ? "credit-note" : "kreditnota") : language === "en" ? "invoice" : "faktura"}-${invoice.number}.pdf`;
    await deliver(Invoice, invoice._id, to, {
      ...mail,
      from: fromName(invoice.seller?.name),
      replyTo: await replyTo(invoice.company),
      attachments: [{ filename: name, content: pdf }],
    });
  });

/** Emails a sent quote with its PDF and the link to answer. */
export const emailQuote = (quoteId, to, { pdfData, url }) =>
  later(`email quote ${quoteId}`, async () => {
    const quote = await Quote.findById(quoteId);
    const language = await customerLanguage(quote.customer);
    const pdf = await pdfBuffer(invoicePdf({ ...(await pdfData(quote)), lang: language }));
    await deliver(Quote, quote._id, to, {
      ...mails.quoteEmail({ quote, url: url(quote), language }),
      from: fromName(quote.seller?.name),
      replyTo: await replyTo(quote.company),
      attachments: [{ filename: `${language === "en" ? "quote" : "tilbud"}-${quote.number}.pdf`, content: pdf }],
    });
  });

/** Emails the job report to the customer (or another address). */
export const emailJobReport = (job, withNames, to) =>
  later(`email report #${job.number}`, async () => {
    const [company, language] = await Promise.all([Company.findById(job.company), customerLanguage(job.customer)]);
    const workspace = await buildWorkspace(job, job.company);
    const pdf = await pdfBuffer(jobReport({ company, job: withNames, workspace, lang: language }));
    await sendMail({
      to,
      ...mails.reportEmail({ company, job, customerName: withNames.customer?.name, language }),
      from: fromName(company.name),
      replyTo: company.email || undefined,
      attachments: [{ filename: `${language === "en" ? "job-report" : "arbeidsrapport"}-${job.number}.pdf`, content: pdf }],
    });
  });

/** Emails an invite link to a new colleague. */
export const emailInvite = ({ user, token, inviter, companyName }) =>
  later(`email invite ${user.email}`, () =>
    sendMail({
      to: user.email,
      ...mails.inviteEmail({ company: companyName, inviter: inviter.name, name: user.name, url: `${env.WEB_URL}/invite/${token}`, days: env.INVITE_TTL_DAYS, language: user.language }),
      from: fromName(companyName),
      replyTo: inviter.email,
    }),
  );
