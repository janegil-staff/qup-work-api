// src/controllers/workspaceController.js
// A job's workspace: checklist, notes, hours and materials, written offline on the phone
// with fieldsync and synced here. Everyone who can see the job can sync it; an invoiced
// job is locked.

import { view } from "fieldsync";
import { User } from "../models/User.js";
import { syncServer, tenantOfJob } from "../config/sync.js";
import { badRequest } from "../utils/httpError.js";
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

/** Every visible record of a job's workspace, by collection. */
async function readWorkspace(job) {
  const server = syncServer();
  const out = { checklist: [], notes: [], hours: [], materials: [] };
  let cursor = "";
  for (;;) {
    const page = await server.changes(tenantOfJob(job), cursor, 1000);
    for (const c of page.changes) {
      const fields = view(c);
      if (fields && out[c.collection]) out[c.collection].push({ id: String(c.id), ...fields });
    }
    if (!page.more) break;
    cursor = page.cursor;
  }
  return out;
}

/** GET /api/jobs/:id/workspace — the office's view: everything, sorted, with names and totals. */
export async function getWorkspace(req, res) {
  const job = await findJob(req, req.valid.params.id);
  const ws = await readWorkspace(job);

  const ids = new Set([...ws.hours.map((h) => h.user), ...ws.notes.map((n) => n.author), ...ws.checklist.map((c) => c.doneBy)].filter(Boolean));
  const users = ids.size ? await User.find({ _id: { $in: [...ids] }, company: req.companyId }) : [];
  const names = new Map(users.map((u) => [String(u._id), { id: String(u._id), name: u.name }]));
  const person = (id) => (id ? names.get(id) || { id } : null);

  const checklist = ws.checklist
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
    .map((c) => ({ ...c, done: Boolean(c.done), doneBy: person(c.doneBy) }));
  const notes = ws.notes.sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? ""))).map((n) => ({ ...n, author: person(n.author) }));
  const entries = ws.hours
    .filter((h) => h.user && h.minutes)
    .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")))
    .map((h) => ({ ...h, user: person(h.user) }));
  const perUser = new Map();
  for (const h of entries) perUser.set(h.user.id, (perUser.get(h.user.id) ?? 0) + h.minutes);
  const materials = ws.materials.sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "nb"));

  res.json({
    workspace: {
      checklist,
      checklistDone: checklist.filter((c) => c.done).length,
      notes,
      hours: {
        entries,
        totalMinutes: entries.reduce((sum, h) => sum + h.minutes, 0),
        byUser: [...perUser].map(([id, minutes]) => ({ user: person(id), minutes })),
      },
      materials,
    },
  });
}
