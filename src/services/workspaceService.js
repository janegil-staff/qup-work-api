// src/services/workspaceService.js
// Reads a job's workspace from the sync store and puts it in order for people to read:
// sorted, with names, totals and photo addresses. Used by the office view and the PDF report.

import { view } from "fieldsync";
import { User } from "../models/User.js";
import { syncServer, tenantOfJob } from "../config/sync.js";
import { WORKSPACE_COLLECTIONS } from "../utils/workspace.js";
import { cloudinaryReady, imageUrl } from "../utils/cloudinary.js";

/** Every visible record of a job's workspace, by collection. */
async function readRecords(job) {
  const server = syncServer();
  const out = Object.fromEntries(WORKSPACE_COLLECTIONS.map((c) => [c, []]));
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

const byText = (key) => (a, b) => String(a[key] ?? "").localeCompare(String(b[key] ?? ""));

/** The workspace of a job in the given company, ready to show. */
export async function buildWorkspace(job, companyId) {
  const ws = await readRecords(job);
  const sig = ws.signature.find((s) => s.id === "customer" && s.image) || null;

  const ids = new Set(
    [...ws.hours.map((h) => h.user), ...ws.notes.map((n) => n.author), ...ws.checklist.map((c) => c.doneBy), ...ws.photos.map((p) => p.takenBy), sig?.collectedBy].filter(Boolean),
  );
  const users = ids.size ? await User.find({ _id: { $in: [...ids] }, company: companyId }) : [];
  const names = new Map(users.map((u) => [String(u._id), { id: String(u._id), name: u.name }]));
  const person = (id) => (id ? names.get(id) || { id } : null);

  const checklist = ws.checklist
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
    .map((c) => ({ ...c, done: Boolean(c.done), doneBy: person(c.doneBy) }));
  const notes = ws.notes.sort(byText("createdAt")).map((n) => ({ ...n, author: person(n.author) }));
  const entries = ws.hours
    .filter((h) => h.user && h.minutes)
    .sort(byText("date"))
    .map((h) => ({ ...h, user: person(h.user) }));
  const perUser = new Map();
  for (const h of entries) perUser.set(h.user.id, (perUser.get(h.user.id) ?? 0) + h.minutes);
  const materials = ws.materials.sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "nb"));
  const photos = ws.photos
    .filter((p) => p.publicId)
    .sort(byText("takenAt"))
    .map((p) => ({
      ...p,
      takenBy: person(p.takenBy),
      url: cloudinaryReady() ? imageUrl(p.publicId) : null,
      thumbUrl: cloudinaryReady() ? imageUrl(p.publicId, "c_fill,w_400,h_400") : null,
    }));

  return {
    checklist,
    checklistDone: checklist.filter((c) => c.done).length,
    notes,
    hours: {
      entries,
      totalMinutes: entries.reduce((sum, h) => sum + h.minutes, 0),
      byUser: [...perUser].map(([id, minutes]) => ({ user: person(id), minutes })),
    },
    materials,
    photos,
    signature: sig && { image: sig.image, signedBy: sig.signedBy ?? null, signedAt: sig.signedAt ?? null, collectedBy: person(sig.collectedBy) },
  };
}
