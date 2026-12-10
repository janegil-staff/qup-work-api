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
