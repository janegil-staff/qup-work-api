// src/utils/workspace.js
// What a job's workspace holds, and what each field may contain. The phone writes these
// records offline with fieldsync; the server checks every field it receives.
//
//   checklist  { text, done, order, doneBy, doneAt }
//   notes      { text, author, createdAt }
//   hours      { user, date: "YYYY-MM-DD", minutes, note }
//   materials  { name, quantity, unit, note }
//   photos     { publicId, caption, takenBy, takenAt, width, height }   (the image is on Cloudinary)
//   signature  { image: "data:image/png;base64,…", signedBy, signedAt, collectedBy }   (record id "customer")
//
// A change carries only the fields that changed, so each field is checked on its own.
// Optional fields may be null.

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const text = (max, { required = false } = {}) => (v) =>
  v === null ? (required ? "is required" : null) : typeof v !== "string" ? "must be text" : required && !v.trim() ? "is required" : v.length > max ? `may be at most ${max} characters` : null;
const bool = () => (v) => (typeof v === "boolean" ? null : "must be true or false");
const number = (min, max, { whole = false } = {}) => (v) =>
  typeof v !== "number" || !Number.isFinite(v) || (whole && !Number.isInteger(v)) ? `must be a ${whole ? "whole " : ""}number` : v < min || v > max ? `must be from ${min} to ${max}` : null;
const userId = ({ required = false } = {}) => (v) => (v === null ? (required ? "is required" : null) : typeof v === "string" && OBJECT_ID.test(v) ? null : "must be a user id");
const isoTime = () => (v) => (v === null || (typeof v === "string" && !Number.isNaN(Date.parse(v))) ? null : "must be a date and time");
/** A Cloudinary public id inside this job's folder, so nobody can point at someone else's images. */
const photoId = () => (v, tenant) => {
  if (typeof v !== "string" || v.length > 300 || !/^[\w/-]+$/.test(v)) return "must be a Cloudinary public id";
  return v.startsWith(`${photoFolder(tenant)}/`) ? null : "must be in this job's photo folder";
};
const MAX_SIGNATURE = 300_000;
const pngDataUrl = () => (v) => {
  const prefix = "data:image/png;base64,";
  if (typeof v !== "string" || !v.startsWith(prefix)) return "must be a PNG data URL";
  if (v.length > MAX_SIGNATURE) return "is too large (at most about 220 KB)";
  const b64 = v.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]+=*$/.test(b64)) return "is not valid base64";
  return Buffer.from(b64.slice(0, 12), "base64").subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? null : "is not a PNG image";
};
const day = () => (v) => {
  if (typeof v !== "string" || !DAY.test(v)) return "must be a date as YYYY-MM-DD";
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? "must be a real date" : null;
};

export const WORKSPACE = {
  checklist: { text: text(300, { required: true }), done: bool(), order: number(-1e9, 1e9), doneBy: userId(), doneAt: isoTime() },
  notes: { text: text(5000, { required: true }), author: userId(), createdAt: isoTime() },
  hours: { user: userId({ required: true }), date: day(), minutes: number(1, 24 * 60, { whole: true }), note: text(500) },
  materials: { name: text(200, { required: true }), quantity: number(0, 1e6), unit: text(20), note: text(500) },
  photos: { publicId: photoId(), caption: text(300), takenBy: userId(), takenAt: isoTime(), width: number(1, 1e5, { whole: true }), height: number(1, 1e5, { whole: true }) },
  signature: { image: pngDataUrl(), signedBy: text(120, { required: true }), signedAt: isoTime(), collectedBy: userId() },
};

/** Where a job's photos go on Cloudinary. @param {string} tenant "job:<id>" */
export const photoFolder = (tenant) => `qupwork/jobs/${String(tenant).replace(/^job:/, "")}`;

export const WORKSPACE_COLLECTIONS = Object.keys(WORKSPACE);

/** For fieldsync's createSyncServer({ validate }): an error message, or null when the change is fine. */
export function workspaceProblem({ collection, id, fields }, tenant) {
  const rules = WORKSPACE[collection];
  if (!rules) return `unknown collection ${collection}`;
  if (collection === "signature" && id !== "customer") return 'signature: the record id must be "customer"';
  for (const [name, value] of Object.entries(fields)) {
    const check = rules[name];
    if (!check) return `${collection}: unknown field ${name}`;
    const why = check(value, tenant);
    if (why) return `${collection}.${name} ${why}`;
  }
  return null;
}
