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
  CORS_ORIGINS: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
