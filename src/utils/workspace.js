// src/utils/workspace.js
// What a job's workspace holds, and what each field may contain. The phone writes these
// records offline with fieldsync; the server checks every field it receives.
//
//   checklist  { text, done, order, doneBy, doneAt }
//   notes      { text, author, createdAt }
//   hours      { user, date: "YYYY-MM-DD", minutes, note }
//   materials  { name, quantity, unit, note }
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
};

export const WORKSPACE_COLLECTIONS = Object.keys(WORKSPACE);

/** For fieldsync's createSyncServer({ validate }): an error message, or null when the change is fine. */
export function workspaceProblem({ collection, fields }) {
  const rules = WORKSPACE[collection];
  if (!rules) return `unknown collection ${collection}`;
  for (const [name, value] of Object.entries(fields)) {
    const check = rules[name];
    if (!check) return `${collection}: unknown field ${name}`;
    const why = check(value);
    if (why) return `${collection}.${name} ${why}`;
  }
  return null;
}
