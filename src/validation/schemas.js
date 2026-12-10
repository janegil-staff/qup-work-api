// src/validation/schemas.js
// What each request must look like.

import { z } from "zod";
import { normalizeOrgNumber } from "../utils/orgNumber.js";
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

export const inviteSchema = z.object({ name, email, role: z.enum(["office", "worker"]), phone });

export const updateUserSchema = z
  .object({ role: z.enum(ROLES).optional(), status: z.enum(["active", "disabled"]).optional(), name: name.optional(), phone })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const updateMeSchema = z
  .object({ name: name.optional(), phone })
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
