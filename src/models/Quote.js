// src/models/Quote.js
// Quotes (tilbud). Like invoices, a draft has no number; sending fixes the number, the
// valid-until date and both parties. The customer accepts or declines with a link, and
// an accepted quote becomes a job.

import crypto from "node:crypto";
import mongoose from "./mongoose.js";
import { lineSchema, partySchema } from "./Invoice.js";

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined"];

const quoteSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    number: Number,
    status: { type: String, enum: QUOTE_STATUSES, default: "draft" },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 5000 },
    lines: [lineSchema],
    note: { type: String, trim: true, maxlength: 1000 },
    validDays: { type: Number, min: 1, max: 365, default: 30 },
    // fixed when sent
    issueDate: Date,
    validUntil: Date,
    seller: partySchema,
    buyer: partySchema,
    totals: { net: Number, vat: Number, gross: Number, byRate: [{ _id: false, rate: Number, base: Number, vat: Number }] },
    sentAt: Date,
    // the last email about it: to whom, and whether it went
    email: { _id: false, to: String, status: { type: String, enum: ["sending", "sent", "failed", "skipped"] }, at: Date, error: String },
    // the customer's answer
    acceptedAt: Date,
    acceptedBy: { type: String, trim: true, maxlength: 120 },
    declinedAt: Date,
    declineReason: { type: String, trim: true, maxlength: 500 },
    answeredVia: { type: String, enum: ["link", "office"] },
    job: { type: mongoose.Schema.Types.ObjectId, ref: "Job" },
    token: { type: String, default: () => crypto.randomBytes(24).toString("base64url") },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

quoteSchema.index({ company: 1, number: 1 }, { unique: true, partialFilterExpression: { number: { $type: "number" } } });
quoteSchema.index({ company: 1, status: 1, createdAt: -1 });
quoteSchema.index({ token: 1 }, { unique: true });

quoteSchema.virtual("expired").get(function expired() {
  return this.status === "sent" && Boolean(this.validUntil) && this.validUntil < new Date(new Date().setUTCHours(0, 0, 0, 0));
});

quoteSchema.set("toJSON", {
  versionKey: false,
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    ret.company = String(ret.company);
    delete ret._id;
    return ret;
  },
});

export const Quote = mongoose.models.Quote || mongoose.model("Quote", quoteSchema);
