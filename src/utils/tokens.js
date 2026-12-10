// src/utils/tokens.js
// Sign-in tokens. An access token is short-lived and sent with every request; a refresh
// token gets new ones. Both carry the user's token version, so signing out everywhere
// (or disabling the user) makes every earlier token useless.

import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

const ISSUER = "qupwork";

export function signAccessToken(user) {
  return jwt.sign(
    { sub: String(user._id), cid: String(user.company), role: user.role, v: user.tokenVersion, typ: "access" },
    env.JWT_SECRET,
    { expiresIn: env.ACCESS_TTL, issuer: ISSUER },
  );
}

export function signRefreshToken(user) {
  return jwt.sign({ sub: String(user._id), v: user.tokenVersion, typ: "refresh" }, env.JWT_SECRET, {
    expiresIn: env.REFRESH_TTL,
    issuer: ISSUER,
  });
}

/** The token's payload, or null if it is invalid, expired or of another type. */
export function verifyToken(token, typ) {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { issuer: ISSUER });
    return payload.typ === typ ? payload : null;
  } catch {
    return null;
  }
}

export function tokenPair(user) {
  return { accessToken: signAccessToken(user), refreshToken: signRefreshToken(user) };
}

/** A random token for links (invites), and its hash for the database. */
export function randomToken() {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
