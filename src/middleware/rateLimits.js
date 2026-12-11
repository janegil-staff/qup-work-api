// src/middleware/rateLimits.js
// Stricter limits on sign-in than on the rest of the API, counted per visitor's IP address.
//
// The website (qupwork-web) calls the API from its own server, so every web visitor would
// share the web server's IP and its limit. The website therefore sends the visitor's IP in
// x-qupwork-client-ip, with the shared secret WEB_SERVER_KEY in x-qupwork-web-key. The IP is
// only believed with the right key, so nobody else can choose an IP to get round the limit.

import crypto from "node:crypto";
import { isIP } from "node:net";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

const tooMany = (_req, res) =>
  res.status(429).json({ error: { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please wait a little and try again." } });

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

/** The visitor's IP: the one the website vouches for, or the one the request came from. */
export function clientIp(req) {
  const vouched = req.get?.("x-qupwork-client-ip")?.trim();
  if (env.WEB_SERVER_KEY && vouched && isIP(vouched) && sameSecret(req.get("x-qupwork-web-key"), env.WEB_SERVER_KEY)) return vouched;
  return req.ip;
}

const common = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: tooMany,
  skip: () => env.isTest,
  // IPv6 addresses are grouped by /56, so one visitor can't get round the limit with many addresses
  keyGenerator: (req) => ipKeyGenerator(clientIp(req)),
};

export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: 20 });
export const apiLimiter = rateLimit({ ...common, windowMs: 60 * 1000, limit: 300 });
