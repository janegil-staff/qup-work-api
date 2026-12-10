// test/jobStatus.test.js
// The status rules for jobs and the job/customer input checks. No database needed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { transitionProblem } from "../src/utils/jobStatus.js";
import { containsAny, escapeRegex } from "../src/utils/search.js";
import { createJobSchema, listJobsQuery, updateJobSchema } from "../src/validation/schemas.js";

const office = { role: "office", isAssignee: false };
const worker = { role: "worker", isAssignee: true };
const ready = { scheduledStart: new Date(), assignees: ["a"] };
const code = (job, to, who) => transitionProblem(job, to, who)?.code ?? null;

test("job status: the allowed moves", () => {
  assert.equal(code({ status: "draft", ...ready }, "scheduled", office), null);
  assert.equal(code({ status: "scheduled" }, "in_progress", office), null);
  assert.equal(code({ status: "in_progress" }, "done", office), null);
  assert.equal(code({ status: "done" }, "in_progress", office), null);
  assert.equal(code({ status: "cancelled" }, "draft", office), null);
  assert.equal(code({ status: "draft" }, "done", office), "STATUS_NOT_ALLOWED");
  assert.equal(code({ status: "invoiced" }, "in_progress", office), "STATUS_NOT_ALLOWED");
  assert.equal(code({ status: "done" }, "done", office), "SAME_STATUS");
});

test("job status: scheduling needs a time and people; cancelling needs a reason", () => {
  assert.equal(code({ status: "draft", assignees: ["a"] }, "scheduled", office), "NOT_READY");
  assert.equal(code({ status: "draft", scheduledStart: new Date(), assignees: [] }, "scheduled", office), "NOT_READY");
  assert.equal(code({ status: "scheduled" }, "cancelled", office), "REASON_REQUIRED");
  assert.equal(transitionProblem({ status: "scheduled" }, "cancelled", { ...office, reason: "  " })?.code, "REASON_REQUIRED");
  assert.equal(transitionProblem({ status: "scheduled" }, "cancelled", { ...office, reason: "Customer called" }), null);
});

test("job status: workers start and finish their own jobs, nothing else", () => {
  assert.equal(code({ status: "scheduled" }, "in_progress", worker), null);
  assert.equal(code({ status: "in_progress" }, "done", worker), null);
  assert.equal(code({ status: "scheduled" }, "in_progress", { role: "worker", isAssignee: false }), "NOT_YOUR_JOB");
  assert.equal(code({ status: "done" }, "in_progress", worker), "OFFICE_ONLY");
  assert.equal(transitionProblem({ status: "scheduled" }, "cancelled", { ...worker, reason: "sick" })?.code, "OFFICE_ONLY");
});

test("search: user text is matched literally, case ignored", () => {
  assert.equal(escapeRegex("a.b*(c)"), "a\\.b\\*\\(c\\)");
  assert.deepEqual(containsAny(["name", "email"], "ole+"), {
    $or: [{ name: { $regex: "ole\\+", $options: "i" } }, { email: { $regex: "ole\\+", $options: "i" } }],
  });
});

test("job input: end after start, statuses as a comma list", () => {
  const customer = "64b000000000000000000001";
  const bad = createJobSchema.safeParse({ title: "Bad", customer, scheduledStart: "2027-01-05T10:00", scheduledEnd: "2027-01-05T09:00" });
  assert.equal(bad.success, false);
  assert.deepEqual(bad.error.issues[0].path, ["scheduledEnd"]);
  assert.equal(createJobSchema.safeParse({ title: "End only", customer, scheduledEnd: "2027-01-05T09:00" }).success, false);
  assert.equal(updateJobSchema.parse({ scheduledStart: null }).scheduledStart, null);
  assert.deepEqual(listJobsQuery.parse({ status: "scheduled, in_progress" }).status, ["scheduled", "in_progress"]);
  assert.equal(listJobsQuery.safeParse({ status: "scheduled,nope" }).success, false);
  assert.equal(listJobsQuery.safeParse({ assignee: "me" }).success, true);
});
