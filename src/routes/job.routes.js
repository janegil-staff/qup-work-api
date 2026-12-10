// src/routes/job.routes.js
import { Router } from "express";
import { changeStatus, createJob, deleteJob, getJob, listJobs, updateJob } from "../controllers/jobController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requirePlan } from "../middleware/plan.js";
import { validate } from "../middleware/validate.js";
import { getWorkspace, pushWorkspace, signPhotoUpload, workspaceChanges } from "../controllers/workspaceController.js";
import { getJobReport } from "../controllers/reportController.js";
import { createJobSchema, idParam, jobStatusSchema, listJobsQuery, reportQuery, updateJobSchema } from "../validation/schemas.js";

const router = Router();

router.use(requireAuth, requirePlan);
router.get("/", validate(listJobsQuery, "query"), listJobs);
router.post("/", requireRole("owner", "office"), validate(createJobSchema), createJob);
router.get("/:id", validate(idParam, "params"), getJob);
router.patch("/:id", requireRole("owner", "office"), validate(idParam, "params"), validate(updateJobSchema), updateJob);
router.post("/:id/status", validate(idParam, "params"), validate(jobStatusSchema), changeStatus);
// the job's workspace, synced offline with fieldsync
router.post("/:id/sync", validate(idParam, "params"), pushWorkspace);
router.get("/:id/changes", validate(idParam, "params"), workspaceChanges);
router.get("/:id/workspace", validate(idParam, "params"), getWorkspace);
router.post("/:id/photos/sign", validate(idParam, "params"), signPhotoUpload);
router.get("/:id/report.pdf", validate(idParam, "params"), validate(reportQuery, "query"), getJobReport);
router.delete("/:id", requireRole("owner", "office"), validate(idParam, "params"), deleteJob);

export default router;
