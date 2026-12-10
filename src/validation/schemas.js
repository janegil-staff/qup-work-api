// src/validation/schemas.js
// What each request must look like.

import { z } from "zod";
import { normalizeOrgNumber } from "../utils/orgNumber.js";
import { normalizeBankAccount } from "../utils/payments.js";
import { ROLES } from "../models/User.js";

const name = z.string().trim().min(1, "Required").max(120);
const email = z.string().trim().toLowerCase().pipe(z.email("Not a valid email address"));
const password = z.string().min(8, "At least 8 characters").max(128);
const phone = z.string().trim().max(30).optional();
const orgNumber = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === "") return undefined;
    const n = normalizeOrgNumber(v);
    if (!n) ctx.addIssue({ code: "custom", message: "Not a valid Norwegian organisation number" });
    return n ?? undefined;
  });

export const registerCompanySchema = z.object({
  companyName: name,
  orgNumber,
  name,
  email,
  password,
  phone,
});

export const loginSchema = z.object({ email, password: z.string().min(1, "Required").max(128) });
export const refreshSchema = z.object({ refreshToken: z.string().min(1, "Required") });
export const acceptInviteSchema = z.object({ token: z.string().min(20, "Not a valid invite").max(200), password, name: name.optional() });

const language = z.enum(["nb", "en"]);

export const inviteSchema = z.object({ name, email, role: z.enum(["office", "worker"]), phone, language: language.optional() });

export const updateUserSchema = z
  .object({ role: z.enum(ROLES).optional(), status: z.enum(["active", "disabled"]).optional(), name: name.optional(), phone })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const updateMeSchema = z
  .object({ name: name.optional(), phone, language: language.optional() })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const updateCompanySchema = z
  .object({
    name: name.optional(),
    orgNumber,
    phone,
    email: email.optional(),
    address: z
      .object({
        street: z.string().trim().max(120).optional(),
        postalCode: z.string().trim().max(12).optional(),
        city: z.string().trim().max(80).optional(),
      })
      .optional(),
    invoiceSettings: z
      .object({
        bankAccount: z
          .string()
          .trim()
          .transform((v, ctx) => {
            const n = normalizeBankAccount(v);
            if (!n) ctx.addIssue({ code: "custom", message: "Not a valid Norwegian bank account number" });
            return n ?? v;
          })
          .optional(),
        hourlyRate: z.number().int("In øre, a whole number").min(0).max(10_000_000).optional(),
        paymentTermsDays: z.number().int().min(0).max(120).optional(),
        vatRegistered: z.boolean().optional(),
        useKid: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const idParam = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/i, "Not a valid id") });

// ── Customers ──

const address = z
  .object({
    street: z.string().trim().max(120).optional(),
    postalCode: z.string().trim().max(12).optional(),
    city: z.string().trim().max(80).optional(),
  })
  .optional();

const optionalText = (max) => z.string().trim().max(max).optional();
const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .optional()
  .transform((v) => (v === "" ? undefined : v))
  .pipe(z.email("Not a valid email address").optional());

const customerFields = {
  type: z.enum(["private", "business"]).optional(),
  name,
  orgNumber,
  contactPerson: optionalText(120),
  email: optionalEmail,
  phone,
  address,
  notes: optionalText(2000),
  language: language.optional(),
};

export const createCustomerSchema = z.object(customerFields);
export const updateCustomerSchema = z
  .object({ ...customerFields, name: name.optional(), archived: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(25);
const yesNo = z.enum(["true", "false"]).transform((v) => v === "true");

export const listCustomersQuery = z.object({ q: z.string().trim().max(100).optional(), archived: yesNo.optional(), page, limit });

// ── Jobs ──

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Not a valid id");
const when = z.coerce.date({ message: "Not a valid date and time" });

const jobFields = {
  title: z.string().trim().min(1, "Required").max(160),
  description: optionalText(5000),
  customer: objectId,
  address,
  priority: z.enum(["low", "normal", "high"]).optional(),
  scheduledStart: when.optional(),
  scheduledEnd: when.optional(),
  assignees: z.array(objectId).max(20).optional(),
};

const endAfterStart = (v) => !(v.scheduledStart && v.scheduledEnd) || v.scheduledEnd > v.scheduledStart;
const endNeedsStart = (v) => !v.scheduledEnd || v.scheduledStart || v.scheduledStart === null;

export const createJobSchema = z
  .object(jobFields)
  .refine(endAfterStart, { message: "The end must be after the start", path: ["scheduledEnd"] })
  .refine(endNeedsStart, { message: "Give a start time too", path: ["scheduledStart"] });

export const updateJobSchema = z
  .object({
    ...jobFields,
    title: jobFields.title.optional(),
    customer: objectId.optional(),
    // null clears the time
    scheduledStart: when.nullable().optional(),
    scheduledEnd: when.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change")
  .refine(endAfterStart, { message: "The end must be after the start", path: ["scheduledEnd"] });

export const jobStatusSchema = z.object({
  status: z.enum(["draft", "scheduled", "in_progress", "done", "cancelled"]),
  reason: optionalText(500),
});

export const listJobsQuery = z
  .object({
    status: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined))
      .pipe(z.array(z.enum(["draft", "scheduled", "in_progress", "done", "invoiced", "cancelled"])).optional()),
    from: when.optional(),
    to: when.optional(),
    assignee: z.union([objectId, z.literal("me")]).optional(),
    customer: objectId.optional(),
    q: z.string().trim().max(100).optional(),
    page,
    limit,
  })
  .refine((v) => !(v.from && v.to) || v.to > v.from, { message: "to must be after from", path: ["to"] });

export const reportQuery = z.object({ lang: z.enum(["nb", "en"]).default("nb") });

// ── Invoices ──

const invoiceLine = z.object({
  description: z.string().trim().min(1, "Required").max(300),
  quantity: z
    .number()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((q) => Math.abs(Math.round(q * 100) - q * 100) < 1e-6, "At most two decimals"),
  unit: z.string().trim().max(20).optional(),
  // øre, before VAT; negative for a discount
  unitPrice: z.number().int("In øre, a whole number").min(-100_000_000_00).max(100_000_000_00),
  vatRate: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(25)]).default(25),
});

export const createInvoiceSchema = z.object({
  customer: objectId,
  jobs: z.array(objectId).max(50).optional(),
  // an accepted quote: its lines, for a fixed price
  quote: objectId.optional(),
  lines: z.array(invoiceLine).max(200).optional(),
  note: optionalText(1000),
  dueDays: z.number().int().min(0).max(120).optional(),
});

export const updateInvoiceSchema = z
  .object({
    lines: z.array(invoiceLine).max(200).optional(),
    note: optionalText(1000),
    dueDays: z.number().int().min(0).max(120).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const creditInvoiceSchema = z.object({
  reason: z.string().trim().min(1, "Say why the invoice is credited").max(500),
  // email the credit note to the customer (default: yes, if they have an email address)
  email: z.boolean().default(true),
  to: email.optional(),
});

/** For sending by email: { email: false } to skip, { to } for another address than the customer's. */
export const emailOptions = z.object({ email: z.boolean().default(true), to: email.optional() }).default({ email: true });

export const pushTokenSchema = z.object({ token: z.string().trim().regex(/^Expo(nent)?PushToken\[[\w-]+\]$/, "Not an Expo push token") });

export const markPaidSchema = z.object({
  method: z.enum(["bank", "other"]).default("bank"),
  paidAt: when.optional(),
});

export const listInvoicesQuery = z.object({
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(["draft", "sent", "paid", "credited", "overdue"])).optional()),
  type: z.enum(["invoice", "credit"]).optional(),
  customer: objectId.optional(),
  page,
  limit,
});

export const payTokenParam = z.object({ token: z.string().regex(/^[\w-]{20,64}$/, "Not a valid link") });

// ── Quotes ──

export const createQuoteSchema = z.object({
  customer: objectId,
  title: z.string().trim().min(1, "Required").max(160),
  description: optionalText(5000),
  lines: z.array(invoiceLine).max(200).optional(),
  note: optionalText(1000),
  validDays: z.number().int().min(1).max(365).optional(),
});

export const updateQuoteSchema = z
  .object({
    title: z.string().trim().min(1, "Required").max(160).optional(),
    description: optionalText(5000),
    lines: z.array(invoiceLine).max(200).optional(),
    note: optionalText(1000),
    validDays: z.number().int().min(1).max(365).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const acceptQuoteSchema = z.object({ name: z.string().trim().min(1, "Write your name").max(120) });
export const declineQuoteSchema = z.object({ reason: optionalText(500) });

export const listQuotesQuery = z.object({
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(["draft", "sent", "accepted", "declined", "expired"])).optional()),
  customer: objectId.optional(),
  page,
  limit,
});
