// src/services/invoicePdf.js
// An invoice or credit note as a PDF, with what Norwegian invoices must show: both parties,
// org numbers (with MVA when registered), number, dates, lines, VAT per rate, account and KID.

import PDFDocument from "pdfkit";
import { useFonts } from "./pdfFonts.js";
import { formatMoney, formatQuantity, lineNet } from "../utils/money.js";
import { formatBankAccount } from "../utils/payments.js";

const WORDS = {
  nb: {
    invoice: "Faktura", credit: "Kreditnota", draft: "Utkast", number: "Fakturanr.", issueDate: "Fakturadato", dueDate: "Forfallsdato",
    kid: "KID", account: "Kontonummer", orgNo: "Org.nr.", vat: "MVA", buyer: "Til", description: "Beskrivelse", quantity: "Antall",
    unit: "Enhet", price: "Pris", vatRate: "MVA %", amount: "Beløp", net: "Sum eks. mva", vatOf: (r, base) => `MVA ${r} % av ${base}`,
    toPay: "Å betale", total: "Totalt", payment: "Betaling", markWith: (n) => `Merk betalingen med fakturanummer ${n}.`,
    payCard: "Betal med kort:", paid: (d) => `Betalt ${d}. Takk!`, creditFor: (n) => `Krediterer faktura ${n}`, reason: "Årsak",
    page: (i, n) => `Side ${i} av ${n}`, currency: "kr",
    quote: "Tilbud", quoteNo: "Tilbudsnr.", quoteDate: "Dato", validUntil: "Gyldig til", answer: "Svar",
    acceptAt: "Godta tilbudet:", accepted: (d, n) => `Godtatt ${d}${n ? ` av ${n}` : ""}.`, declined: (d) => `Avslått ${d}.`,
  },
  en: {
    invoice: "Invoice", credit: "Credit note", draft: "Draft", number: "Invoice no.", issueDate: "Invoice date", dueDate: "Due date",
    kid: "KID", account: "Account number", orgNo: "Org. no.", vat: "VAT", buyer: "To", description: "Description", quantity: "Qty",
    unit: "Unit", price: "Price", vatRate: "VAT %", amount: "Amount", net: "Total excl. VAT", vatOf: (r, base) => `VAT ${r} % of ${base}`,
    toPay: "Amount due", total: "Total", payment: "Payment", markWith: (n) => `Please mark the payment with invoice number ${n}.`,
    payCard: "Pay by card:", paid: (d) => `Paid ${d}. Thank you!`, creditFor: (n) => `Credits invoice ${n}`, reason: "Reason",
    page: (i, n) => `Page ${i} of ${n}`, currency: "NOK",
    quote: "Quote", quoteNo: "Quote no.", quoteDate: "Date", validUntil: "Valid until", answer: "Your answer",
    acceptAt: "Accept the quote:", accepted: (d, n) => `Accepted ${d}${n ? ` by ${n}` : ""}.`, declined: (d) => `Declined ${d}.`,
  },
};

const GREY = "#6b7280";
const LINE = "#d1d5db";
const orgText = (n) => (n ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : "");

/**
 * @param {{ invoice: object, creditForNumber?: number, payUrl?: string, acceptUrl?: string, lang?: "nb" | "en" }} data
 *   invoice: { type: "invoice" | "credit" | "quote", status, number, issueDate, dueDate, validUntil, kid, seller, buyer,
 *              lines, totals, note, reason, paidAt, title, description, acceptedAt, acceptedBy, declinedAt }
 */
export function invoicePdf({ invoice: inv, creditForNumber, payUrl, acceptUrl, lang = "nb" }) {
  const w = WORDS[lang] || WORDS.nb;
  const locale = lang === "en" ? "en-GB" : "nb-NO";
  const date = (d) => (d ? new Intl.DateTimeFormat(locale, { timeZone: "Europe/Oslo", dateStyle: "short" }).format(new Date(d)) : "");
  const money = (ore) => formatMoney(ore, lang);
  const isCredit = inv.type === "credit";
  const isQuote = inv.type === "quote";
  const title = `${isQuote ? w.quote : isCredit ? w.credit : w.invoice}${inv.status === "draft" ? ` (${w.draft})` : ""}`;

  const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true, info: { Title: `${title} ${inv.number ?? ""}`.trim(), Author: inv.seller?.name } });
  useFonts(doc);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const s = inv.seller || {};
  const b = inv.buyer || {};
  const addressLines = (p) => [p.address?.street, [p.address?.postalCode, p.address?.city].filter(Boolean).join(" ")].filter(Boolean);

  // ── Seller (left) and the invoice's facts (right) ──
  const top = doc.y;
  doc.font("bold").fontSize(16).text(s.name || "", left, top, { width: width * 0.55 });
  doc.font("regular").fontSize(9).fillColor(GREY);
  for (const line of addressLines(s)) doc.text(line, { width: width * 0.55 });
  if (s.orgNumber) doc.text(`${w.orgNo} ${orgText(s.orgNumber)}${s.vatRegistered ? ` ${w.vat}` : ""}`);
  for (const line of [s.phone, s.email].filter(Boolean)) doc.text(line);
  const leftBottom = doc.y;

  const factsX = left + width * 0.58;
  const factsW = width * 0.42;
  doc.fillColor("black").font("bold").fontSize(20).text(title, factsX, top, { width: factsW, align: "right" });
  doc.moveDown(0.3);
  const fact = (label, value) => {
    if (!value) return;
    const y = doc.y;
    doc.font("regular").fontSize(9).fillColor(GREY).text(label, factsX, y, { width: factsW * 0.5 });
    doc.fillColor("black").text(String(value), factsX + factsW * 0.5, y, { width: factsW * 0.5, align: "right" });
  };
  if (isQuote) {
    fact(w.quoteNo, inv.number);
    fact(w.quoteDate, date(inv.issueDate));
    fact(w.validUntil, date(inv.validUntil));
  } else {
    fact(w.number, inv.number);
    fact(w.issueDate, date(inv.issueDate));
    if (!isCredit) fact(w.dueDate, date(inv.dueDate));
    if (!isCredit) fact(w.kid, inv.kid);
    if (!isCredit) fact(w.account, formatBankAccount(s.bankAccount));
  }

  // ── Buyer ──
  doc.y = Math.max(leftBottom, doc.y) + 25;
  doc.font("regular").fontSize(9).fillColor(GREY).text(w.buyer, left);
  doc.fillColor("black").font("bold").fontSize(11).text(b.name || "", left);
  doc.font("regular").fontSize(10);
  for (const line of addressLines(b)) doc.text(line, left);
  if (b.orgNumber) doc.text(`${w.orgNo} ${orgText(b.orgNumber)}`, left);

  if (isQuote && inv.title) {
    doc.moveDown(0.8).font("bold").fontSize(12).text(inv.title, left, doc.y, { width });
    if (inv.description) doc.font("regular").fontSize(10).text(inv.description, left, doc.y, { width });
  }
  if (isCredit) {
    doc.moveDown(0.8).font("bold").text(w.creditFor(creditForNumber ?? ""), left);
    if (inv.reason) doc.font("regular").text(`${w.reason}: ${inv.reason}`, left, doc.y, { width });
  }

  // ── Lines ──
  const cols = [
    [w.description, 0.4, "left"],
    [w.quantity, 0.1, "right"],
    [w.unit, 0.08, "left"],
    [w.price, 0.15, "right"],
    [w.vatRate, 0.09, "right"],
    [w.amount, 0.18, "right"],
  ];
  const tableRow = (values, { bold = false } = {}) => {
    if (doc.y > doc.page.height - 90) doc.addPage();
    const y = doc.y;
    let x = left;
    let bottom = y;
    doc.font(bold ? "bold" : "regular").fontSize(9).fillColor("black");
    cols.forEach(([, share, align], i) => {
      const cw = width * share;
      // a gap after every column but the last
      doc.text(String(values[i] ?? ""), x, y, { width: i === cols.length - 1 ? cw : cw - 10, align });
      bottom = Math.max(bottom, doc.y);
      x += cw;
    });
    doc.x = left;
    doc.y = bottom + 4;
  };
  doc.moveDown(1.5);
  tableRow(cols.map((c) => c[0]), { bold: true });
  doc.moveTo(left, doc.y - 1).lineTo(left + width, doc.y - 1).strokeColor(LINE).stroke();
  doc.y += 3;
  for (const l of inv.lines) {
    tableRow([l.description, formatQuantity(l.quantity, lang), l.unit || "", money(l.unitPrice), `${l.vatRate}`, money(lineNet(l))]);
  }
  doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor(LINE).stroke();
  doc.y += 6;

  // ── Totals ──
  const t = inv.totals;
  const totalRow = (label, value, { bold = false } = {}) => {
    if (doc.y > doc.page.height - 90) doc.addPage();
    const y = doc.y;
    doc.font(bold ? "bold" : "regular").fontSize(bold ? 11 : 9).fillColor("black");
    doc.text(label, left + width * 0.45, y, { width: width * 0.35, align: "right" });
    doc.text(value, left + width * 0.8, y, { width: width * 0.2, align: "right" });
    doc.y += 3;
  };
  totalRow(w.net, money(t.net));
  for (const r of t.byRate.filter((x) => x.rate > 0)) totalRow(w.vatOf(r.rate, money(r.base)), money(r.vat));
  totalRow(`${isCredit || isQuote ? w.total : w.toPay} (${w.currency})`, money(t.gross), { bold: true });

  // ── Payment ──
  if (isQuote && inv.status !== "draft") {
    doc.moveDown(1.5).font("bold").fontSize(11).text(w.answer, left);
    doc.font("regular").fontSize(10);
    if (inv.status === "accepted") doc.text(w.accepted(date(inv.acceptedAt), inv.acceptedBy), left);
    else if (inv.status === "declined") doc.text(w.declined(date(inv.declinedAt)), left);
    else if (acceptUrl) doc.text(`${w.acceptAt} ${acceptUrl}`, left, doc.y, { width, link: acceptUrl, underline: true });
  }
  if (!isCredit && !isQuote && inv.status !== "draft") {
    doc.moveDown(1.5).font("bold").fontSize(11).text(w.payment, left);
    doc.font("regular").fontSize(10);
    if (inv.status === "paid") doc.text(w.paid(date(inv.paidAt)), left);
    else {
      doc.text(`${w.account}: ${formatBankAccount(s.bankAccount)}`, left);
      if (inv.kid) doc.text(`${w.kid}: ${inv.kid}`, left);
      else doc.text(w.markWith(inv.number), left);
      doc.text(`${w.toPay}: ${money(t.gross)} ${w.currency} · ${w.dueDate}: ${date(inv.dueDate)}`, left);
      if (payUrl) doc.moveDown(0.4).text(`${w.payCard} ${payUrl}`, left, doc.y, { width, link: payUrl, underline: true });
    }
  }
  if (inv.note) doc.moveDown(1).font("regular").fontSize(9).fillColor(GREY).text(inv.note, left, doc.y, { width }).fillColor("black");

  // ── Footer ──
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("regular").fontSize(8).fillColor(GREY);
    const footer = [s.name, s.orgNumber && `${w.orgNo} ${orgText(s.orgNumber)}${s.vatRegistered ? ` ${w.vat}` : ""}`, !isQuote && s.bankAccount && formatBankAccount(s.bankAccount)].filter(Boolean).join(" · ");
    doc.text(footer, left, doc.page.height - 35, { width: width * 0.75, lineBreak: false });
    doc.text(w.page(i + 1, range.count), left + width * 0.75, doc.page.height - 35, { width: width * 0.25, align: "right", lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return doc;
}
