// src/controllers/meController.js
// The signed-in user.

import { Company } from "../models/Company.js";
import { User } from "../models/User.js";

const MAX_PHONES = 10;

/** GET /api/me */
export async function getMe(req, res) {
  const company = await Company.findById(req.companyId);
  res.json({ user: req.user, company });
}

/** PATCH /api/me */
export async function updateMe(req, res) {
  Object.assign(req.user, req.valid.body);
  await req.user.save();
  res.json({ user: req.user });
}

/** POST /api/me/push-tokens — { token }: this phone wants push messages. A token moves to whoever signs in last on that phone. */
export async function addPushToken(req, res) {
  const { token } = req.valid.body;
  // one phone, one user: take the token off anyone else who had it
  const others = await User.find({ "pushTokens.token": token, _id: { $ne: req.user._id } }).select("+pushTokens");
  for (const other of others) {
    await User.updateOne({ _id: other._id }, { $set: { pushTokens: other.pushTokens.filter((t) => t.token !== token) } });
  }
  const me = await User.findById(req.user._id).select("+pushTokens");
  const tokens = [{ token, addedAt: new Date() }, ...(me.pushTokens ?? []).filter((t) => t.token !== token)].slice(0, MAX_PHONES);
  await User.updateOne({ _id: me._id }, { $set: { pushTokens: tokens } });
  res.status(204).end();
}

/** DELETE /api/me/push-tokens — { token }: e.g. on signing out on the phone. */
export async function removePushToken(req, res) {
  const { token } = req.valid.body;
  const me = await User.findById(req.user._id).select("+pushTokens");
  await User.updateOne({ _id: me._id }, { $set: { pushTokens: (me.pushTokens ?? []).filter((t) => t.token !== token) } });
  res.status(204).end();
}
