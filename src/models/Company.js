// src/models/Company.js
// A trades firm using Qup Work. Everything else belongs to one company.

import mongoose from "mongoose";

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
    plan: { type: String, enum: ["trial", "active", "cancelled"], default: "trial" },
    trialEndsAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  },
  { timestamps: true },
);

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
