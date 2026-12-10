// src/controllers/jobController.js
// Jobs: listing, creating, editing, scheduling, assigning and moving them through their statuses.
// Workers only ever see the jobs they are assigned to.

import { Job } from "../models/Job.js";
import { Customer } from "../models/Customer.js";
import { User } from "../models/User.js";
import { nextNumber } from "../models/Counter.js";
import { badRequest, forbidden, notFound } from "../utils/httpError.js";
import { transitionProblem } from "../utils/jobStatus.js";
import { containsAny } from "../utils/search.js";
import { jobAssigned, jobCancelled, jobDone, jobRescheduled } from "../services/notify.js";

const isWorker = (req) => req.user.role === "worker";
const isAssignee = (job, user) => job.assignees.some((a) => String(a) === String(user._id));

/** The job, if it is in the user's company and (for workers) assigned to them. */
export async function findJob(req, id) {
  const job = await Job.findOne({ _id: id, company: req.companyId });
  if (!job || (isWorker(req) && !isAssignee(job, req.user))) throw notFound("JOB_NOT_FOUND", "No such job");
  return job;
}

/** Checks that the customer and the people belong to this company. */
async function checkRefs(req, { customer, assignees }) {
  if (customer && !(await Customer.exists({ _id: customer, company: req.companyId }))) {
    throw badRequest("INVALID_CUSTOMER", "No such customer in your company", [{ path: "customer", message: "not found" }]);
  }
  if (assignees?.length) {
    const unique = [...new Set(assignees.map(String))];
    const found = await User.countDocuments({ _id: { $in: unique }, company: req.companyId, status: "active" });
    if (found !== unique.length) {
      throw badRequest("INVALID_ASSIGNEE", "Only active people in your company can be put on a job", [{ path: "assignees", message: "not all found" }]);
    }
    return unique;
  }
  return assignees;
}

/** Jobs that overlap in time for the same people, so the office can see a double booking. */
async function overlaps(req, job) {
  if (!job.scheduledStart || !job.scheduledEnd || !job.assignees.length) return [];
  const others = await Job.find({
    company: req.companyId,
    _id: { $ne: job._id },
    status: { $in: ["scheduled", "in_progress"] },
    assignees: { $in: job.assignees },
    scheduledStart: { $lt: job.scheduledEnd },
    scheduledEnd: { $gt: job.scheduledStart },
  });
  const mine = new Set(job.assignees.map(String));
  return others.flatMap((o) =>
    o.assignees.filter((a) => mine.has(String(a))).map((a) => ({ code: "DOUBLE_BOOKED", user: String(a), job: String(o._id), number: o.number })),
  );
}

/** Adds the customer's and people's names, so a list needs no extra requests. */
export async function withRefs(req, jobs) {
  const customerIds = [...new Set(jobs.map((j) => String(j.customer)))];
  const userIds = [...new Set(jobs.flatMap((j) => j.assignees.map(String)))];
  const [customers, users] = await Promise.all([
    customerIds.length ? Customer.find({ _id: { $in: customerIds }, company: req.companyId }) : [],
    userIds.length ? User.find({ _id: { $in: userIds }, company: req.companyId }) : [],
  ]);
  const c = new Map(customers.map((x) => [String(x._id), { id: String(x._id), name: x.name, phone: x.phone, email: x.email }]));
  const u = new Map(users.map((x) => [String(x._id), { id: String(x._id), name: x.name, role: x.role }]));
  return jobs.map((j) => {
    const out = j.toJSON();
    out.customer = c.get(String(j.customer)) || { id: String(j.customer) };
    out.assignees = j.assignees.map((a) => u.get(String(a)) || { id: String(a) });
    return out;
  });
}

/** GET /api/jobs?status=&from=&to=&assignee=&customer=&q=&page=&limit= */
export async function listJobs(req, res) {
  const { status, from, to, assignee, customer, q, page, limit } = req.valid.query;
  const filter = { company: req.companyId };
  if (status) filter.status = { $in: status };
  if (customer) filter.customer = customer;
  if (isWorker(req) || assignee === "me") filter.assignees = req.user._id;
  else if (assignee) filter.assignees = assignee;
  if (from || to) {
    // jobs that touch the period: start before its end, and end (or start) after its beginning
    if (to) filter.scheduledStart = { $lt: to };
    if (from) filter.$and = [{ $or: [{ scheduledEnd: { $gt: from } }, { scheduledEnd: null, scheduledStart: { $gte: from } }] }];
  }
  if (q) {
    const n = Number(q.replace(/^#/, ""));
    Object.assign(filter, Number.isInteger(n) && n > 0 ? { number: n } : containsAny(["title", "description", "address.street", "address.city"], q));
  }
  const [jobs, total] = await Promise.all([
    Job.find(filter).sort({ scheduledStart: 1, number: 1 }).skip((page - 1) * limit).limit(limit),
    Job.countDocuments(filter),
  ]);
  res.json({ jobs: await withRefs(req, jobs), page, limit, total });
}

/** GET /api/jobs/:id */
export async function getJob(req, res) {
  const job = await findJob(req, req.valid.params.id);
  const [out] = await withRefs(req, [job]);
  res.json({ job: out });
}

/** POST /api/jobs — owner or office. Scheduled right away when it has a time and people. */
export async function createJob(req, res) {
  const data = req.valid.body;
  const assignees = await checkRefs(req, data);
  const customer = await Customer.findOne({ _id: data.customer, company: req.companyId });
  const job = new Job({
    ...data,
    assignees: assignees || [],
    address: data.address || customer.address?.toObject?.() || {},
    company: req.companyId,
    createdBy: req.user._id,
    number: await nextNumber(req.companyId, "job"),
  });
  job.status = job.scheduledStart && job.assignees.length ? "scheduled" : "draft";
  job.history.push({ status: job.status, by: req.user._id });
  await job.save();
  jobAssigned(job, job.assignees, req.user._id);
  const [out] = await withRefs(req, [job]);
  res.status(201).json({ job: out, warnings: await overlaps(req, job) });
}

/** PATCH /api/jobs/:id — owner or office: details, time, people. Not after invoicing. */
export async function updateJob(req, res) {
  const job = await findJob(req, req.valid.params.id);
  if (job.status === "invoiced") throw badRequest("JOB_LOCKED", "An invoiced job can't be changed");
  const changes = req.valid.body;
  const assignees = await checkRefs(req, changes);
  const before = { people: new Set(job.assignees.map(String)), start: job.scheduledStart?.getTime(), end: job.scheduledEnd?.getTime() };
  const { address, scheduledStart, scheduledEnd, ...rest } = changes;
  Object.assign(job, rest);
  if (assignees) job.assignees = assignees;
  if (address) job.address = { ...job.address?.toObject?.(), ...address };
  if (scheduledStart !== undefined) job.scheduledStart = scheduledStart ?? undefined;
  if (scheduledEnd !== undefined) job.scheduledEnd = scheduledEnd ?? undefined;
  if (job.scheduledEnd && (!job.scheduledStart || job.scheduledEnd <= job.scheduledStart)) {
    throw badRequest("INVALID_INPUT", "The end must be after the start", [{ path: "scheduledEnd", message: "must be after the start" }]);
  }
  // a scheduled job that loses its time or its people goes back to draft
  if (job.status === "scheduled" && (!job.scheduledStart || !job.assignees.length)) {
    job.status = "draft";
    job.history.push({ status: "draft", by: req.user._id, note: "no time or no people" });
  }
  await job.save();
  // tell people who were put on the job, and those already on it if the time moved
  if (!["done", "invoiced", "cancelled"].includes(job.status)) {
    const added = job.assignees.filter((a) => !before.people.has(String(a)));
    const stayed = job.assignees.filter((a) => before.people.has(String(a)));
    const moved = job.scheduledStart?.getTime() !== before.start || job.scheduledEnd?.getTime() !== before.end;
    if (added.length) jobAssigned(job, added, req.user._id);
    if (moved && stayed.length) jobRescheduled(job, stayed, req.user._id);
  }
  const [out] = await withRefs(req, [job]);
  res.json({ job: out, warnings: await overlaps(req, job) });
}

/** POST /api/jobs/:id/status — { status, reason? }. Workers may start and finish their own jobs. */
export async function changeStatus(req, res) {
  const { status, reason } = req.valid.body;
  const job = await findJob(req, req.valid.params.id);
  const problem = transitionProblem(job, status, { role: req.user.role, isAssignee: isAssignee(job, req.user), reason });
  if (problem) {
    if (problem.code === "OFFICE_ONLY" || problem.code === "NOT_YOUR_JOB") throw forbidden(problem.code, problem.message);
    throw badRequest(problem.code, problem.message);
  }
  const now = new Date();
  if (status === "in_progress" && !job.startedAt) job.startedAt = now;
  if (status === "done") job.completedAt = now;
  if (job.status === "done" && status === "in_progress") job.completedAt = undefined;
  if (status === "cancelled") job.cancelReason = reason;
  if (job.status === "cancelled") job.cancelReason = undefined;
  job.status = status;
  job.history.push({ status, at: now, by: req.user._id, note: reason });
  await job.save();
  if (status === "cancelled") jobCancelled(job, req.user._id);
  if (status === "done") jobDone(job, req.user);
  const [out] = await withRefs(req, [job]);
  res.json({ job: out });
}

/** DELETE /api/jobs/:id — owner or office, only drafts and cancelled jobs. */
export async function deleteJob(req, res) {
  const job = await findJob(req, req.valid.params.id);
  if (!["draft", "cancelled"].includes(job.status)) throw badRequest("CANCEL_FIRST", "Cancel the job first; only drafts and cancelled jobs can be deleted");
  await job.deleteOne();
  res.status(204).end();
}
