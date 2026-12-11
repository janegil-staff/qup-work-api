// src/config/env.js
// Settings from environment variables, checked once at start-up.

import crypto from "node:crypto";

const NODE_ENV = process.env.NODE_ENV || "development";
const isProduction = NODE_ENV === "production";
const isTest = NODE_ENV === "test";

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing setting ${name} (see .env.example)`);
  return value;
}

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (isProduction) required("JWT_SECRET");
  // Development and tests: a new secret each start, so old tokens stop working after a restart
  jwtSecret = crypto.randomBytes(48).toString("base64");
  if (!isTest) console.warn("JWT_SECRET is not set: using a temporary one. Sign-ins end when the server restarts.");
}
if (isProduction && jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

export const env = {
  NODE_ENV,
  isProduction,
  isTest,
  PORT: Number(process.env.PORT) || 4000,
  MONGODB_URI: process.env.MONGODB_URI || "",
  JWT_SECRET: jwtSecret,
  ACCESS_TTL: process.env.ACCESS_TTL || "15m",
  REFRESH_TTL: process.env.REFRESH_TTL || "30d",
  INVITE_TTL_DAYS: Number(process.env.INVITE_TTL_DAYS) || 7,
  // Cloudinary, for job photos (the phone uploads straight to Cloudinary with a signature from us)
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || "",
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || "",
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || "",
  // Stripe: the platform's secret key, and the signing secrets of the two webhook endpoints
  // (one for the platform's own events, one for events from the companies' connected accounts)
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "",
  STRIPE_CONNECT_WEBHOOK_SECRET: process.env.STRIPE_CONNECT_WEBHOOK_SECRET || "",
  // The price of Qup Work's subscription (a recurring Price in Stripe, e.g. price_123)
  STRIPE_PRICE_ID: process.env.STRIPE_PRICE_ID || "",
  // Qup Work's share of each card payment, in percent (0 = nothing)
  STRIPE_FEE_PERCENT: Number(process.env.STRIPE_FEE_PERCENT) || 0,
  // Email through Resend (resend.com); without a key, emails are only logged
  RESEND_API_KEY: process.env.RESEND_API_KEY || "",
  MAIL_FROM: process.env.MAIL_FROM || "Qup Work <noreply@qupwork.no>",
  // Push through Expo; the access token is only needed if "enhanced push security" is on
  EXPO_ACCESS_TOKEN: process.env.EXPO_ACCESS_TOKEN || "",
  // Shared with qupwork-web, so the API believes the visitor IPs the website passes on
  // (for rate limits). Any long random string, the same in both; at least 32 characters.
  WEB_SERVER_KEY: process.env.WEB_SERVER_KEY || "",
  // The website, for links in invoices and back from Stripe
  WEB_URL: (process.env.WEB_URL || "http://localhost:3000").replace(/\/$/, ""),
  CORS_ORIGINS: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
