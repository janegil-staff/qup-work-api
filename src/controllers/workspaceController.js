// src/controllers/workspaceController.js
// A job's workspace: checklist, notes, hours, materials, photos and the customer's signature,
// written offline on the phone with fieldsync and synced here. Everyone who can see the job
// can sync it; an invoiced job is locked.

import { syncServer, tenantOfJob } from "../config/sync.js";
import { HttpError, badRequest } from "../utils/httpError.js";
import { cloudinaryReady, uploadSignature } from "../utils/cloudinary.js";
import { photoFolder } from "../utils/workspace.js";
import { buildWorkspace } from "../services/workspaceService.js";
import { findJob } from "./jobController.js";

/** fieldsync's request errors as our 400s; anything else is a server error. */
async function asHttp(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e?.code === "BAD_REQUEST") throw badRequest("INVALID_SYNC", e.message);
    throw e;
  }
}

/** POST /api/jobs/:id/sync — { ops } from fieldsync's createSync → { results } */
export async function pushWorkspace(req, res) {
  const job = await findJob(req, req.valid.params.id);
  const ops = req.body?.ops;
  if (job.status === "invoiced" && Array.isArray(ops)) {
    // refused for good, so the phone parks the changes instead of retrying
    const results = ops.filter((op) => typeof op?.opId === "string").map((op) => ({ opId: op.opId, ok: false, retry: false, error: "JOB_LOCKED: the job is invoiced" }));
    return res.json({ results });
  }
  const results = await asHttp(() => syncServer().push(tenantOfJob(job), ops));
  res.json({ results });
}

/** GET /api/jobs/:id/changes?since=&limit= — for fieldsync's replica.pull → { changes, cursor, more } */
export async function workspaceChanges(req, res) {
  const job = await findJob(req, req.valid.params.id);
  const page = await asHttp(() => syncServer().changes(tenantOfJob(job), req.query.since, req.query.limit));
  res.json(page);
}

/** GET /api/jobs/:id/workspace — the office's view: everything, sorted, with names and totals. */
export async function getWorkspace(req, res) {
  const job = await findJob(req, req.valid.params.id);
  res.json({ workspace: await buildWorkspace(job, req.companyId) });
}

/**
 * POST /api/jobs/:id/photos/sign — a signature for uploading one photo straight to Cloudinary.
 * The phone then saves { publicId, … } from Cloudinary's answer as a "photos" record.
 */
export async function signPhotoUpload(req, res) {
  const job = await findJob(req, req.valid.params.id);
  if (!cloudinaryReady()) throw new HttpError(503, "PHOTOS_NOT_SET_UP", "Photo uploads are not set up on the server");
  if (job.status === "invoiced") throw badRequest("JOB_LOCKED", "An invoiced job can't be changed");
  res.json(uploadSignature(photoFolder(tenantOfJob(job))));
}
