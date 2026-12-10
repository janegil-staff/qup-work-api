// src/controllers/meController.js
// The signed-in user.

import { Company } from "../models/Company.js";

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
