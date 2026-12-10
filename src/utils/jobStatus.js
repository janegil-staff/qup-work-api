// src/utils/jobStatus.js
// How a job may move between statuses, and who may move it.
//
//   draft ──► scheduled ──► in_progress ──► done ──► (invoiced, in a later step)
//     ▲  │         │  ▲          │            │
//     │  └──► cancelled ◄────────┘            │
//     └────────────┘  └── back to scheduled   └── reopened (office)
//
// Workers may only start and finish jobs they are assigned to.

export const TRANSITIONS = {
  draft: ["scheduled", "cancelled"],
  scheduled: ["in_progress", "draft", "cancelled"],
  in_progress: ["done", "scheduled", "cancelled"],
  done: ["in_progress"],
  cancelled: ["draft"],
  invoiced: [],
};

const WORKER_MOVES = new Set(["scheduled>in_progress", "in_progress>done"]);

/**
 * Why `to` is not allowed for this job and user, as { code, message }, or null when it is.
 * @param {{ status: string, scheduledStart?: Date, assignees?: unknown[] }} job
 * @param {string} to
 * @param {{ role: string, isAssignee: boolean, reason?: string }} who
 */
export function transitionProblem(job, to, { role, isAssignee, reason }) {
  if (job.status === to) return { code: "SAME_STATUS", message: `The job is already ${to.replace("_", " ")}` };
  if (!(TRANSITIONS[job.status] || []).includes(to)) {
    return { code: "STATUS_NOT_ALLOWED", message: `A job that is ${job.status.replace("_", " ")} can't become ${to.replace("_", " ")}` };
  }
  if (role === "worker") {
    if (!isAssignee) return { code: "NOT_YOUR_JOB", message: "Only the people on this job can change it" };
    if (!WORKER_MOVES.has(`${job.status}>${to}`)) return { code: "OFFICE_ONLY", message: "Ask the office to make this change" };
  }
  if (to === "scheduled" && (!job.scheduledStart || !job.assignees?.length)) {
    return { code: "NOT_READY", message: "Give the job a time and at least one person first" };
  }
  if (to === "cancelled" && !reason?.trim()) return { code: "REASON_REQUIRED", message: "Say why the job is cancelled" };
  return null;
}
