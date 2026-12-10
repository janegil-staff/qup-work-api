// src/controllers/userController.js
// The people in a company: listing, inviting, changing roles and turning accounts off.
// Every query is limited to the signed-in user's company.

import { User } from "../models/User.js";
import { Company } from "../models/Company.js";
import { emailInvite } from "../services/notify.js";
import { env } from "../config/env.js";
import { randomToken } from "../utils/tokens.js";
import { badRequest, conflict, forbidden, notFound } from "../utils/httpError.js";

/** GET /api/users */
export async function listUsers(req, res) {
  const users = await User.find({ company: req.companyId }).sort({ role: 1, name: 1 });
  res.json({ users });
}

/** GET /api/users/:id */
export async function getUser(req, res) {
  const user = await User.findOne({ _id: req.valid.params.id, company: req.companyId });
  if (!user) throw notFound("USER_NOT_FOUND", "No such person in your company");
  res.json({ user });
}

/**
 * POST /api/users/invite — owner or office. Returns the invite token once, so the app can
 * share the link; sending it by email comes in a later step.
 */
export async function inviteUser(req, res) {
  const { name, email, role, phone, language } = req.valid.body;
  const existing = await User.findOne({ email });
  if (existing) throw conflict("EMAIL_IN_USE", "That email address already has an account");

  const { token, hash } = randomToken();
  const user = await User.create({
    company: req.companyId,
    name,
    email,
    phone,
    role,
    language,
    status: "invited",
    inviteTokenHash: hash,
    inviteExpiresAt: new Date(Date.now() + env.INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
    invitedBy: req.user._id,
  });
  const company = await Company.findById(req.companyId);
  emailInvite({ user, token, inviter: req.user, companyName: company?.name });
  // the token is also returned, so the office can share the link another way
  res.status(201).json({ user, inviteToken: token, emailedTo: user.email });
}

/** POST /api/users/:id/reinvite — a new invite link for someone who hasn't accepted yet. */
export async function reinviteUser(req, res) {
  const user = await User.findOne({ _id: req.valid.params.id, company: req.companyId });
  if (!user) throw notFound("USER_NOT_FOUND", "No such person in your company");
  if (user.status !== "invited") throw badRequest("ALREADY_ACCEPTED", "This person has already accepted the invite");
  const { token, hash } = randomToken();
  user.inviteTokenHash = hash;
  user.inviteExpiresAt = new Date(Date.now() + env.INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  await user.save();
  const company = await Company.findById(req.companyId);
  emailInvite({ user, token, inviter: req.user, companyName: company?.name });
  res.json({ user, inviteToken: token, emailedTo: user.email });
}

/**
 * PATCH /api/users/:id — owner only: role, status (active/disabled), name, phone.
 * The company always keeps at least one active owner.
 */
export async function updateUser(req, res) {
  const changes = req.valid.body;
  const user = await User.findOne({ _id: req.valid.params.id, company: req.companyId });
  if (!user) throw notFound("USER_NOT_FOUND", "No such person in your company");

  const isSelf = user._id.equals(req.user._id);
  if (isSelf && (changes.role || changes.status)) throw forbidden("CANNOT_CHANGE_SELF", "Ask another owner to change your own role or status");
  if (changes.status === "active" && user.status === "invited") throw badRequest("NOT_ACCEPTED", "This person hasn't accepted the invite yet");

  const losesOwner = user.role === "owner" && user.status === "active" && ((changes.role && changes.role !== "owner") || changes.status === "disabled");
  if (losesOwner) {
    const owners = await User.countDocuments({ company: req.companyId, role: "owner", status: "active" });
    if (owners <= 1) throw badRequest("LAST_OWNER", "The company needs at least one active owner");
  }

  const signOut = (changes.role && changes.role !== user.role) || changes.status === "disabled";
  Object.assign(user, changes);
  if (signOut) user.tokenVersion += 1; // the new role or the lock takes effect at once
  await user.save();
  res.json({ user });
}

/** DELETE /api/users/:id — owner only: removes someone who never accepted the invite. Others are turned off instead. */
export async function deleteInvite(req, res) {
  const user = await User.findOne({ _id: req.valid.params.id, company: req.companyId });
  if (!user) throw notFound("USER_NOT_FOUND", "No such person in your company");
  if (user.status !== "invited") throw badRequest("USE_DISABLE", "Turn this account off instead, so their past work keeps its name");
  await user.deleteOne();
  res.status(204).end();
}
