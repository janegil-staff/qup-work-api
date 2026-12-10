// src/utils/orgNumber.js
// Norwegian organisation numbers: 9 digits, the last a MOD11 check digit.

const WEIGHTS = [3, 2, 7, 6, 5, 4, 3, 2];

/** "923 609 016" → "923609016", or null when it is not a valid organisation number. */
export function normalizeOrgNumber(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const digits = String(value).replace(/[\s.-]/g, "");
  if (!/^\d{9}$/.test(digits)) return null;
  const sum = WEIGHTS.reduce((s, w, i) => s + w * Number(digits[i]), 0);
  const rest = sum % 11;
  const check = rest === 0 ? 0 : 11 - rest;
  if (check === 10 || check !== Number(digits[8])) return null;
  return digits;
}
