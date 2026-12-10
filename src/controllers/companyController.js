// src/controllers/companyController.js
// The signed-in user's company.

import { Company } from "../models/Company.js";
import { conflict, notFound } from "../utils/httpError.js";

/** GET /api/company */
export async function getCompany(req, res) {
  const company = await Company.findById(req.companyId);
  if (!company) throw notFound("COMPANY_NOT_FOUND", "Company not found");
  res.json({ company });
}

/** PATCH /api/company — owner only. */
export async function updateCompany(req, res) {
  const changes = req.valid.body;
  if (changes.orgNumber && (await Company.exists({ orgNumber: changes.orgNumber, _id: { $ne: req.companyId } }))) {
    throw conflict("ORG_NUMBER_IN_USE", "That organisation number is already registered");
  }
  const company = await Company.findById(req.companyId);
  if (!company) throw notFound("COMPANY_NOT_FOUND", "Company not found");
  const { address, invoiceSettings, ...rest } = changes;
  Object.assign(company, rest);
  if (address) company.address = { ...company.address?.toObject?.(), ...address };
  if (invoiceSettings) company.invoiceSettings = { ...company.invoiceSettings?.toObject?.(), ...invoiceSettings };
  await company.save();
  res.json({ company });
}
