// src/routes/job.routes.js
import { Router } from "express";
import { changeStatus, createJob, deleteJob, getJob, listJobs, updateJob } from "../controllers/jobController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { createJobSchema, idParam, jobStatusSchema, listJobsQuery, updateJobSchema } from "../validation/schemas.js";

const router = Router();

router.use(requireAuth);
router.get("/", validate(listJobsQuery, "query"), listJobs);
router.post("/", requireRole("owner", "office"), validate(createJobSchema), createJob);
router.get("/:id", validate(idParam, "params"), getJob);
router.patch("/:id", requireRole("owner", "office"), validate(idParam, "params"), validate(updateJobSchema), updateJob);
router.post("/:id/status", validate(idParam, "params"), validate(jobStatusSchema), changeStatus);
router.delete("/:id", requireRole("owner", "office"), validate(idParam, "params"), deleteJob);

export default router;
