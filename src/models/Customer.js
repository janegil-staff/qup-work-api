// src/models/Customer.js
// Someone a company does jobs for: a private person or a business.

import mongoose from "./mongoose.js";

const addressSchema = new mongoose.Schema(
  {
    street: { type: String, trim: true, maxlength: 120 },
    postalCode: { type: String, trim: true, maxlength: 12 },
    city: { type: String, trim: true, maxlength: 80 },
  },
  { _id: false },
);

const customerSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    type: { type: String, enum: ["private", "business"], default: "private" },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // For businesses in Norway; checked with the MOD11 check digit
    orgNumber: { type: String, trim: true },
    contactPerson: { type: String, trim: true, maxlength: 120 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 30 },
    address: { type: addressSchema, default: () => ({}) },
    notes: { type: String, trim: true, maxlength: 2000 },
    // language for quotes, invoices, reports and emails to this customer
    language: { type: String, enum: ["nb", "en"], default: "nb" },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true },
);

customerSchema.index({ company: 1, name: 1 });

customerSchema.set("toJSON", {
  versionKey: false,
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    ret.company = String(ret.company);
    delete ret._id;
    return ret;
  },
});

export { addressSchema };
export const Customer = mongoose.models.Customer || mongoose.model("Customer", customerSchema);
