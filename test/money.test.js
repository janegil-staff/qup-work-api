// test/money.test.js
// Money, VAT, bank accounts and KID numbers. No database needed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatMoney, formatQuantity, invoiceTotals, lineNet } from "../src/utils/money.js";
import { formatBankAccount, isValidKid, kidFor, mod10, normalizeBankAccount } from "../src/utils/payments.js";
import { createInvoiceSchema, updateCompanySchema } from "../src/validation/schemas.js";

test("money: lines in øre, VAT rounded per rate", () => {
  assert.equal(lineNet({ quantity: 5.5, unitPrice: 89000 }), 489500);
  const t = invoiceTotals([
    { quantity: 5.5, unitPrice: 89000, vatRate: 25 },
    { quantity: 3, unitPrice: 33333, vatRate: 25 },
    { quantity: 1, unitPrice: 10000, vatRate: 15 },
    { quantity: 1, unitPrice: -5000, vatRate: 25 },
  ]);
  assert.deepEqual(t.byRate, [
    { rate: 25, base: 584499, vat: 146125 },
    { rate: 15, base: 10000, vat: 1500 },
  ]);
  assert.equal(t.net, 594499);
  assert.equal(t.vat, 147625);
  assert.equal(t.gross, 742124);
});

test("money: written the Norwegian and the English way", () => {
  assert.equal(formatMoney(123456789), "1 234 567,89");
  assert.equal(formatMoney(123456789, "en"), "1,234,567.89");
  assert.equal(formatMoney(5), "0,05");
  assert.equal(formatMoney(-150000), "-1 500,00");
  assert.equal(formatQuantity(5.5), "5,5");
  assert.equal(formatQuantity(3, "en"), "3");
});

test("bank accounts: MOD11, printed in groups", () => {
  assert.equal(normalizeBankAccount("8601 11 17947"), "86011117947");
  assert.equal(normalizeBankAccount("8601.11.17947"), "86011117947");
  assert.equal(normalizeBankAccount("86011117948"), null);
  assert.equal(normalizeBankAccount("8601111794"), null);
  assert.equal(formatBankAccount("86011117947"), "8601 11 17947");
});

test("KID: MOD10 (Luhn) check digit", () => {
  assert.equal(mod10("7992739871"), "3"); // the textbook example
  assert.equal(kidFor(1), "00000018");
  assert.equal(kidFor(12345678), "123456782");
  assert.ok(isValidKid(kidFor(1001)));
  assert.equal(isValidKid("00000019"), false);
});

test("input: invoice settings and lines are checked", () => {
  assert.equal(updateCompanySchema.parse({ invoiceSettings: { bankAccount: "8601 11 17947" } }).invoiceSettings.bankAccount, "86011117947");
  assert.equal(updateCompanySchema.safeParse({ invoiceSettings: { bankAccount: "1234 56 78901" } }).success, false);
  assert.equal(updateCompanySchema.safeParse({ invoiceSettings: { hourlyRate: 890.5 } }).success, false);
  const customer = "64b000000000000000000001";
  const line = { description: "Arbeid", quantity: 2.25, unitPrice: 89000 };
  assert.equal(createInvoiceSchema.parse({ customer, lines: [line] }).lines[0].vatRate, 25);
  assert.equal(createInvoiceSchema.safeParse({ customer, lines: [{ ...line, quantity: 2.255 }] }).success, false);
  assert.equal(createInvoiceSchema.safeParse({ customer, lines: [{ ...line, vatRate: 20 }] }).success, false);
});
