// src/middleware/rateLimits.js
// Stricter limits on sign-in than on the rest of the API.

import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

const tooMany = (_req, res) =>
  res.status(429).json({ error: { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please wait a little and try again." } });

const common = { standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany, skip: () => env.isTest };

export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: 20 });
export const apiLimiter = rateLimit({ ...common, windowMs: 60 * 1000, limit: 300 });
