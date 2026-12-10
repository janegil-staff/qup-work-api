// src/controllers/reportController.js
// The job report as a PDF, for the office to send to the customer and for the job's records.

import { Company } from "../models/Company.js";
import { buildWorkspace } from "../services/workspaceService.js";
import { jobReport } from "../services/jobReport.js";
import { Customer } from "../models/Customer.js";
import { badRequest } from "../utils/httpError.js";
import { emailJobReport } from "../services/notify.js";
import { findJob, withRefs } from "./jobController.js";

/** GET /api/jobs/:id/report.pdf?lang=nb|en — everyone who can see the job. */
export async function getJobReport(req, res) {
  const job = await findJob(req, req.valid.params.id);
  const [company, [withNames], workspace] = await Promise.all([
    Company.findById(req.companyId),
    withRefs(req, [job]),
    buildWorkspace(job, req.companyId),
  ]);
  const doc = jobReport({ company, job: withNames, workspace, lang: req.valid.query.lang });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="job-${job.number}.pdf"`);
  doc.pipe(res);
}

/** POST /api/jobs/:id/report/send — { to? }: emails the job report to the customer, in their language. */
export async function sendJobReport(req, res) {
  const job = await findJob(req, req.valid.params.id);
  const customer = await Customer.findOne({ _id: job.customer, company: req.companyId });
  const to = req.valid.body.to ?? customer?.email;
  if (!to) throw badRequest("NO_EMAIL", "The customer has no email address; give one with `to`");
  const [withNames] = await withRefs(req, [job]);
  emailJobReport(job, withNames, to);
  res.status(202).json({ to });
}
