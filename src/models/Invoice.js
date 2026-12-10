// src/models/Invoice.js
// Invoices and credit notes. A draft has no number; the number, KID and copies of the
// seller's and buyer's details are fixed when it is sent, so a sent invoice never changes.
// Numbers count up per company without gaps, as Norwegian bookkeeping rules require.

import crypto from "node:crypto";
import mongoose from "./mongoose.js";
import { VAT_RATES } from "../utils/money.js";

export const INVOICE_STATUSES = ["draft", "sent", "paid", "credited"];

export const lineSchema = new mongoose.Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 300 },
    quantity: { type: Number, required: true },
    unit: { type: String, trim: true, maxlength: 20 },
    // øre per unit, before VAT
    unitPrice: { type: Number, required: true },
    vatRate: { type: Number, enum: VAT_RATES, default: 25 },
    job: { type: mongoose.Schema.Types.ObjectId, ref: "Job" },
  },
  { _id: false },
);

export const partySchema = new mongoose.Schema(
  {
    name: String,
    orgNumber: String,
    email: String,
    phone: String,
    address: { street: String, postalCode: String, city: String },
    bankAccount: String,
    vatRegistered: Boolean,
  },
  { _id: false },
);

const invoiceSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    type: { type: String, enum: ["invoice", "credit"], default: "invoice" },
    number: Number,
    status: { type: String, enum: INVOICE_STATUSES, default: "draft" },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
    jobs: [{ type: mongoose.Schema.Types.ObjectId, ref: "Job" }],
    lines: [lineSchema],
    note: { type: String, trim: true, maxlength: 1000 },
    dueDays: { type: Number, min: 0, max: 120 },
    // fixed when sent
    issueDate: Date,
    dueDate: Date,
    kid: String,
    seller: partySchema,
    buyer: partySchema,
    totals: { net: Number, vat: Number, gross: Number, byRate: [{ _id: false, rate: Number, base: Number, vat: Number }] },
    // credit notes: which invoice they cancel, and why
    // a fixed-price invoice from an accepted quote
    quote: { type: mongoose.Schema.Types.ObjectId, ref: "Quote" },
    creditFor: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice" },
    creditedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice" },
    reason: { type: String, trim: true, maxlength: 500 },
    // payment
    paidAt: Date,
    payment: {
      method: { type: String, enum: ["card", "bank", "other"] },
      amount: Number,
      stripeSessionId: String,
      stripePaymentIntent: String,
    },
    // the customer's link to see and pay the invoice, without signing in
    payToken: { type: String, default: () => crypto.randomBytes(24).toString("base64url") },
    sentAt: Date,
    // the last email about it: to whom, and whether it went
    email: { _id: false, to: String, status: { type: String, enum: ["sending", "sent", "failed", "skipped"] }, at: Date, error: String },
    reminders: [{ _id: false, at: Date, to: String }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

invoiceSchema.index({ company: 1, number: 1 }, { unique: true, partialFilterExpression: { number: { $type: "number" } } });
invoiceSchema.index({ company: 1, status: 1, createdAt: -1 });
invoiceSchema.index({ company: 1, jobs: 1 });
invoiceSchema.index({ payToken: 1 }, { unique: true });

invoiceSchema.virtual("overdue").get(function overdue() {
  return this.type === "invoice" && this.status === "sent" && Boolean(this.dueDate) && this.dueDate < startOfToday();
});

function startOfToday() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

invoiceSchema.set("toJSON", {
  versionKey: false,
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    ret.company = String(ret.company);
    delete ret._id;
    return ret;
  },
});

export const Invoice = mongoose.models.Invoice || mongoose.model("Invoice", invoiceSchema);
