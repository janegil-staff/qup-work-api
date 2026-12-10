// src/controllers/authController.js
// Registering a company, signing in and out, refreshing tokens and accepting invites.

import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { Company } from "../models/Company.js";
import { User } from "../models/User.js";
import { hashToken, tokenPair, verifyToken } from "../utils/tokens.js";
import { badRequest, conflict, forbidden, unauthorized } from "../utils/httpError.js";

const BCRYPT_ROUNDS = 12;
// Compared against when the email is unknown, so a wrong email takes as long as a wrong password
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", BCRYPT_ROUNDS);

const session = (user, company) => ({ user, company, ...tokenPair(user) });

/** POST /api/auth/register — a new company and its owner. */
export async function registerCompany(req, res) {
  const { companyName, orgNumber, name, email, password, phone } = req.valid.body;
  if (await User.exists({ email })) throw conflict("EMAIL_IN_USE", "That email address already has an account");
  if (orgNumber && (await Company.exists({ orgNumber }))) throw conflict("ORG_NUMBER_IN_USE", "That organisation number is already registered");

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const company = new Company({ name: companyName, orgNumber });
  const user = new User({ company: company._id, name, email, phone, role: "owner", status: "active", passwordHash, lastLoginAt: new Date() });

  await company.save();
  try {
    await user.save();
  } catch (err) {
    await Company.deleteOne({ _id: company._id }); // don't leave a company without an owner
    throw err;
  }
  res.status(201).json(session(user, company));
}

/** POST /api/auth/login */
export async function login(req, res) {
  const { email, password } = req.valid.body;
  const user = await User.findOne({ email }).select("+passwordHash");
  const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
  if (!user || !user.passwordHash || !ok) throw unauthorized("WRONG_LOGIN", "Wrong email or password");
  if (user.status === "disabled") throw forbidden("ACCOUNT_DISABLED", "This account has been turned off by your company");

  user.lastLoginAt = new Date();
  await user.save();
  const company = await Company.findById(user.company);
  res.json(session(user, company));
}

/** POST /api/auth/refresh — new tokens for a valid refresh token. */
export async function refresh(req, res) {
  const payload = verifyToken(req.valid.body.refreshToken, "refresh");
  const user = payload && mongoose.isValidObjectId(payload.sub) ? await User.findById(payload.sub) : null;
  if (!user || user.status !== "active" || user.tokenVersion !== payload.v) throw unauthorized("SESSION_ENDED", "Please sign in again");
  res.json(tokenPair(user));
}

/** POST /api/auth/logout — signs the user out on every device. */
export async function logout(req, res) {
  await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
  res.status(204).end();
}

/** POST /api/auth/accept-invite — sets a password and signs in. */
export async function acceptInvite(req, res) {
  const { token, password, name } = req.valid.body;
  const user = await User.findOne({ inviteTokenHash: hashToken(token), status: "invited" }).select("+inviteExpiresAt");
  if (!user || !user.inviteExpiresAt || user.inviteExpiresAt < new Date()) {
    throw badRequest("INVITE_INVALID", "This invite has expired or was already used. Ask your company for a new one.");
  }
  user.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  user.status = "active";
  user.inviteTokenHash = undefined;
  user.inviteExpiresAt = undefined;
  user.lastLoginAt = new Date();
  if (name) user.name = name;
  await user.save();
  const company = await Company.findById(user.company);
  res.json(session(user, company));
}
