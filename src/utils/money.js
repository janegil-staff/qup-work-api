// src/utils/money.js
// Money is kept in øre (whole numbers): 1 234,50 kr is 123450. VAT is rounded per rate,
// the way Norwegian invoices show it.

export const VAT_RATES = [0, 12, 15, 25];

/** A line's amount before VAT, in øre. */
export const lineNet = (line) => Math.round(line.quantity * line.unitPrice);

/** Totals for invoice lines: { net, vat, gross, byRate: [{ rate, base, vat }] }, all in øre. */
export function invoiceTotals(lines) {
  const byRate = new Map();
  for (const line of lines) byRate.set(line.vatRate, (byRate.get(line.vatRate) ?? 0) + lineNet(line));
  const rates = [...byRate]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => ({ rate, base, vat: Math.round((base * rate) / 100) }));
  const net = rates.reduce((s, r) => s + r.base, 0);
  const vat = rates.reduce((s, r) => s + r.vat, 0);
  return { net, vat, gross: net + vat, byRate: rates };
}

/** 123450 → "1 234,50" (nb) or "1,234.50" (en). Plain characters only, so every PDF font has them. */
export function formatMoney(ore, lang = "nb") {
  const negative = ore < 0;
  const abs = Math.abs(Math.round(ore));
  const kroner = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "en" ? "," : " ");
  const text = `${kroner}${lang === "en" ? "." : ","}${String(abs % 100).padStart(2, "0")}`;
  return negative ? `-${text}` : text;
}

/** 5.5 → "5,5" (nb) or "5.5" (en); up to two decimals. */
export function formatQuantity(q, lang = "nb") {
  const text = String(Math.round(q * 100) / 100);
  return lang === "en" ? text : text.replace(".", ",");
}
