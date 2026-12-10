// src/controllers/customerController.js
// A company's customers. Owner and office manage them; workers see a customer through their jobs.

import { Customer } from "../models/Customer.js";
import { Job } from "../models/Job.js";
import { badRequest, notFound } from "../utils/httpError.js";
import { containsAny } from "../utils/search.js";

const findCustomer = async (req, id) => {
  const customer = await Customer.findOne({ _id: id, company: req.companyId });
  if (!customer) throw notFound("CUSTOMER_NOT_FOUND", "No such customer in your company");
  return customer;
};

/** GET /api/customers?q=&archived=&page=&limit= */
export async function listCustomers(req, res) {
  const { q, archived = false, page, limit } = req.valid.query;
  const filter = { company: req.companyId, archived, ...(q ? containsAny(["name", "email", "phone", "contactPerson", "address.city"], q) : {}) };
  const [customers, total] = await Promise.all([
    Customer.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit),
    Customer.countDocuments(filter),
  ]);
  res.json({ customers, page, limit, total });
}

/** GET /api/customers/:id — with the number of jobs. */
export async function getCustomer(req, res) {
  const customer = await findCustomer(req, req.valid.params.id);
  const jobCount = await Job.countDocuments({ company: req.companyId, customer: customer._id });
  res.json({ customer, jobCount });
}

/** POST /api/customers */
export async function createCustomer(req, res) {
  const data = req.valid.body;
  if (data.orgNumber && data.type !== "business") data.type = "business";
  const customer = await Customer.create({ ...data, company: req.companyId });
  res.status(201).json({ customer });
}

/** PATCH /api/customers/:id — also archives and restores (archived: true/false). */
export async function updateCustomer(req, res) {
  const customer = await findCustomer(req, req.valid.params.id);
  const { address, ...rest } = req.valid.body;
  Object.assign(customer, rest);
  if (address) customer.address = { ...customer.address?.toObject?.(), ...address };
  if (customer.orgNumber && customer.type !== "business") customer.type = "business";
  await customer.save();
  res.json({ customer });
}

/** DELETE /api/customers/:id — only a customer without jobs; others are archived instead. */
export async function deleteCustomer(req, res) {
  const customer = await findCustomer(req, req.valid.params.id);
  if (await Job.exists({ company: req.companyId, customer: customer._id })) {
    throw badRequest("HAS_JOBS", "This customer has jobs. Archive the customer instead, so the jobs keep their customer.");
  }
  await customer.deleteOne();
  res.status(204).end();
}
