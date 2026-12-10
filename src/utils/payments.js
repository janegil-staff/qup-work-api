// src/utils/payments.js
// Norwegian bank account numbers and KID numbers.

/** "1503 12 34567" → "15031234567", or null when the MOD11 check digit is wrong. */
export function normalizeBankAccount(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const digits = String(value).replace(/[\s.-]/g, "");
  if (!/^\d{11}$/.test(digits)) return null;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((s, w, i) => s + w * Number(digits[i]), 0);
  const rest = sum % 11;
  const check = rest === 0 ? 0 : 11 - rest;
  return check !== 10 && check === Number(digits[10]) ? digits : null;
}

/** "15031234567" → "1503 12 34567", the way it is printed on invoices. */
export const formatBankAccount = (digits) => (digits ? `${digits.slice(0, 4)} ${digits.slice(4, 6)} ${digits.slice(6)}` : "");

/** The MOD10 (Luhn) check digit for a string of digits. */
export function mod10(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}

/** The KID for an invoice number: the number with at least 7 digits, then a MOD10 check digit. */
export function kidFor(invoiceNumber) {
  const base = String(invoiceNumber).padStart(7, "0");
  return base + mod10(base);
}

export const isValidKid = (kid) => typeof kid === "string" && /^\d{2,25}$/.test(kid) && mod10(kid.slice(0, -1)) === kid.slice(-1);
