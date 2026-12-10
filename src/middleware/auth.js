// src/middleware/auth.js
// requireAuth: a valid access token from an active user. requireRole: one of the given roles.

import { User } from "../models/User.js";
import { verifyToken } from "../utils/tokens.js";
import { forbidden, unauthorized } from "../utils/httpError.js";

export async function requireAuth(req, _res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  const payload = token && verifyToken(token, "access");
  if (!payload) return next(unauthorized());

  const user = await User.findById(payload.sub);
  // Signed out everywhere, disabled or deleted since the token was made
  if (!user || user.status !== "active" || user.tokenVersion !== payload.v) return next(unauthorized());

  req.user = user;
  req.companyId = user.company;
  next();
}

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden("ROLE_REQUIRED", `Only ${roles.join(" or ")} can do this`));
  next();
};
