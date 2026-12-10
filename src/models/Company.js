// src/models/Company.js
// A trades firm using Qup Work. Everything else belongs to one company.

import mongoose from "./mongoose.js";

const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // Norwegian organisation number, 9 digits; optional for firms outside Norway
    orgNumber: { type: String, trim: true, default: undefined },
    country: { type: String, default: "NO", uppercase: true, minlength: 2, maxlength: 2 },
    phone: { type: String, trim: true, maxlength: 30 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    address: {
      street: { type: String, trim: true, maxlength: 120 },
      postalCode: { type: String, trim: true, maxlength: 12 },
      city: { type: String, trim: true, maxlength: 80 },
    },
    // How the company invoices: account for payment, hourly rate (øre, before VAT), terms
    invoiceSettings: {
      bankAccount: { type: String, trim: true },
      hourlyRate: { type: Number, min: 0, default: 0 },
      paymentTermsDays: { type: Number, min: 0, max: 120, default: 14 },
      // registered for VAT (MVA): if not, invoices carry no VAT
      vatRegistered: { type: Boolean, default: true },
      // KID only with an OCR agreement with the bank; otherwise customers pay with the invoice number
      useKid: { type: Boolean, default: false },
    },
    // Card payments from customers go to the company's own Stripe account (Stripe Connect)
    stripe: {
      accountId: { type: String },
      chargesEnabled: { type: Boolean, default: false },
      detailsSubmitted: { type: Boolean, default: false },
    },
    // Qup Work's own subscription (Stripe Billing on Qup's account). "active" while Stripe
    // says active, trialing or past due; the 30-day trial needs no card.
    plan: { type: String, enum: ["trial", "active", "cancelled"], default: "trial" },
    subscription: {
      customerId: String,
      subscriptionId: String,
      status: String,
      currentPeriodEnd: Date,
      cancelAtPeriodEnd: Boolean,
    },
    trialEndsAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  },
  { timestamps: true },
);

// the Stripe webhook finds the company by its connected account
companySchema.index({ "stripe.accountId": 1 }, { sparse: true });
companySchema.index({ orgNumber: 1 }, { unique: true, partialFilterExpression: { orgNumber: { $type: "string" } } });

companySchema.set("toJSON", {
  versionKey: false,
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    delete ret._id;
    return ret;
  },
});

export const Company = mongoose.models.Company || mongoose.model("Company", companySchema);
