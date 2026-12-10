// src/middleware/plan.js
// Without a trial or a subscription, the company can still read everything but not change
// anything. Phones keep their changes and send them once the plan is back.

import { Company } from "../models/Company.js";
import { HttpError } from "../utils/httpError.js";
import { planStatus } from "../utils/plan.js";

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** After requireAuth. */
export async function requirePlan(req, _res, next) {
  if (READS.has(req.method)) return next();
  const company = await Company.findById(req.companyId);
  if (!company || !planStatus(company).access) {
    throw new HttpError(402, "PLAN_REQUIRED", "The trial has ended. The owner can start a subscription under Settings → Billing.");
  }
  next();
}
