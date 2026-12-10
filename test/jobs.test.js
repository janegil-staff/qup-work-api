// test/jobs.test.js
// Customers and jobs, end to end: numbering, scheduling, double bookings, who sees what,
// status rules, and keeping companies apart.
// Like db.test.js: a real MongoDB with MONGODB_URI set, otherwise the in-memory stand-in.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDb } from "../src/config/db.js";
import { Company } from "../src/models/Company.js";
import { User } from "../src/models/User.js";
import { Customer } from "../src/models/Customer.js";
import { Job } from "../src/models/Job.js";
import { Counter } from "../src/models/Counter.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { settled } from "../src/utils/background.js";

const uri = process.env.MONGODB_URI;

describe(uri ? "customers and jobs with MongoDB" : "customers and jobs with the in-memory stand-in", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (s) => ({ authorization: `Bearer ${s.accessToken}` });
  const at = (day, hour) => `2027-01-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;
  let boss; // owner
  let ola; // worker
  let siv; // worker
  let other; // owner of another company
  let hansen; // a customer

  async function addWorker(name, email) {
    const inv = await api().post("/api/users/invite").set(auth(boss)).send({ name, email, role: "worker" });
    return (await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: `${name}-password` })).body;
  }

  before(async () => {
    if (!uri) {
      useFakeModels([Company, User, Customer, Job, Counter], {
        User: ["email"],
        Company: ["orgNumber"],
        Job: [["company", "number"]],
        Counter: [["company", "key"]],
      });
    } else {
      const url = new URL(uri);
      url.pathname = `/qupwork_test_jobs_${Date.now()}`;
      await connectDb(url.toString());
    }
    boss = (await api().post("/api/auth/register").send({ companyName: "Rør & Varme AS", name: "Kari", email: "kari@jobs.no", password: "longenough1" })).body;
    other = (await api().post("/api/auth/register").send({ companyName: "Elektro AS", name: "Ali", email: "ali@jobs.no", password: "longenough1" })).body;
    ola = await addWorker("Ola", "ola@jobs.no");
    siv = await addWorker("Siv", "siv@jobs.no");
  });
  after(async () => {
    await settled(); // emails and push still on their way
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("customers: create, org number makes a business, search", async () => {
    const res = await api()
      .post("/api/customers")
      .set(auth(boss))
      .send({ name: "Hansen Eiendom", orgNumber: "923 609 016", phone: "+47 900 00 000", address: { street: "Storgata 1", postalCode: "0155", city: "Oslo" } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.customer.type, "business");
    assert.equal(res.body.customer.orgNumber, "923609016");
    hansen = res.body.customer;
    await api().post("/api/customers").set(auth(boss)).send({ name: "Berit Olsen", address: { city: "Bergen" } });
    const found = await api().get("/api/customers?q=bergen").set(auth(boss));
    assert.deepEqual(found.body.customers.map((c) => c.name), ["Berit Olsen"]);
    const all = await api().get("/api/customers").set(auth(boss));
    assert.deepEqual(all.body.customers.map((c) => c.name), ["Berit Olsen", "Hansen Eiendom"]);
    assert.equal(all.body.total, 2);
  });

  test("customers: workers can't manage them; other companies can't see them", async () => {
    assert.equal((await api().get("/api/customers").set(auth(ola))).status, 403);
    assert.equal((await api().get(`/api/customers/${hansen.id}`).set(auth(other))).status, 404);
    assert.equal((await api().get("/api/customers").set(auth(other))).body.total, 0);
  });

  test("jobs: numbers count up; time and people make it scheduled, otherwise draft", async () => {
    const draft = await api().post("/api/jobs").set(auth(boss)).send({ title: "Befaring bad", customer: hansen.id });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    assert.equal(draft.body.job.number, 1);
    assert.equal(draft.body.job.status, "draft");
    assert.equal(draft.body.job.address.city, "Oslo"); // from the customer
    assert.equal(draft.body.job.customer.name, "Hansen Eiendom");
    const planned = await api()
      .post("/api/jobs")
      .set(auth(boss))
      .send({ title: "Bytte varmtvannsbereder", customer: hansen.id, scheduledStart: at(5, 8), scheduledEnd: at(5, 12), assignees: [ola.user.id] });
    assert.equal(planned.body.job.number, 2);
    assert.equal(planned.body.job.status, "scheduled");
    assert.deepEqual(planned.body.job.assignees, [{ id: ola.user.id, name: "Ola", role: "worker" }]);
    assert.deepEqual(planned.body.warnings, []);
    // another company starts at 1
    const elektro = await api().post("/api/customers").set(auth(other)).send({ name: "Kunde" });
    const theirs = await api().post("/api/jobs").set(auth(other)).send({ title: "Ny sikringsskap", customer: elektro.body.customer.id });
    assert.equal(theirs.body.job.number, 1);
  });

  test("jobs: someone else's customer or people are refused", async () => {
    const elektro = (await api().get("/api/customers").set(auth(other))).body.customers[0];
    const wrongCustomer = await api().post("/api/jobs").set(auth(boss)).send({ title: "X", customer: elektro.id });
    assert.equal(wrongCustomer.body.error.code, "INVALID_CUSTOMER");
    const wrongPerson = await api().post("/api/jobs").set(auth(boss)).send({ title: "X", customer: hansen.id, assignees: [other.user.id] });
    assert.equal(wrongPerson.body.error.code, "INVALID_ASSIGNEE");
    const workerCreates = await api().post("/api/jobs").set(auth(ola)).send({ title: "X", customer: hansen.id });
    assert.equal(workerCreates.status, 403);
  });

  test("jobs: double booking gives a warning, not an error", async () => {
    const res = await api()
      .post("/api/jobs")
      .set(auth(boss))
      .send({ title: "Lekkasje kjøkken", customer: hansen.id, scheduledStart: at(5, 11), scheduledEnd: at(5, 14), assignees: [ola.user.id, siv.user.id] });
    assert.equal(res.status, 201);
    assert.equal(res.body.job.number, 3);
    assert.deepEqual(res.body.warnings, [{ code: "DOUBLE_BOOKED", user: ola.user.id, job: res.body.warnings[0]?.job, number: 2 }]);
    // right after the other job ends is fine
    const after12 = await api().patch(`/api/jobs/${res.body.job.id}`).set(auth(boss)).send({ scheduledStart: at(5, 12) });
    assert.equal(after12.status, 200, JSON.stringify(after12.body));
    assert.deepEqual(after12.body.warnings, []);
  });

  test("jobs: a worker sees only their own jobs", async () => {
    const mine = await api().get("/api/jobs").set(auth(siv));
    assert.deepEqual(mine.body.jobs.map((j) => j.number), [3]);
    const all = (await api().get("/api/jobs").set(auth(boss))).body.jobs;
    const two = all.find((j) => j.number === 2);
    assert.equal((await api().get(`/api/jobs/${two.id}`).set(auth(siv))).status, 404);
    assert.equal((await api().get(`/api/jobs/${two.id}`).set(auth(ola))).status, 200);
    // asking for someone else's jobs changes nothing for a worker
    const sneaky = await api().get(`/api/jobs?assignee=${ola.user.id}`).set(auth(siv));
    assert.deepEqual(sneaky.body.jobs.map((j) => j.number), [3]);
  });

  test("jobs: list filters — status, period, person, #number and text", async () => {
    const nums = async (query) => (await api().get(`/api/jobs${query}`).set(auth(boss))).body.jobs.map((j) => j.number);
    assert.deepEqual(await nums(""), [1, 2, 3]); // no time first, then by start
    assert.deepEqual(await nums("?status=draft"), [1]);
    assert.deepEqual(await nums("?status=draft,scheduled"), [1, 2, 3]);
    assert.deepEqual(await nums(`?from=${at(5, 12)}&to=${at(6, 0)}`), [3]);
    assert.deepEqual(await nums(`?from=${at(5, 0)}&to=${at(5, 9)}`), [2]);
    assert.deepEqual(await nums(`?assignee=${siv.user.id}`), [3]);
    assert.deepEqual(await nums("?q=%232"), [2]);
    assert.deepEqual(await nums("?q=KJØKKEN"), [3]);
    assert.deepEqual(await nums("?limit=1&page=2"), [2]);
    assert.equal((await api().get("/api/jobs?status=nope").set(auth(boss))).status, 400);
  });

  test("jobs: a worker starts and finishes their own job; the office reopens it", async () => {
    const two = (await api().get("/api/jobs?q=%232").set(auth(boss))).body.jobs[0];
    const status = (s, who, body = {}) => api().post(`/api/jobs/${two.id}/status`).set(auth(who)).send({ status: s, ...body });
    assert.equal((await status("in_progress", siv)).status, 404); // not Siv's job
    const started = await status("in_progress", ola);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.ok(started.body.job.startedAt);
    const cancel = await status("cancelled", ola, { reason: "tired" });
    assert.equal(cancel.status, 403);
    assert.equal(cancel.body.error.code, "OFFICE_ONLY");
    const done = await status("done", ola);
    assert.ok(done.body.job.completedAt);
    assert.equal((await status("in_progress", ola)).body.error.code, "OFFICE_ONLY");
    const reopened = await status("in_progress", boss);
    assert.equal(reopened.body.job.status, "in_progress");
    assert.equal(reopened.body.job.completedAt, undefined);
    assert.deepEqual(reopened.body.job.history.map((h) => h.status), ["scheduled", "in_progress", "done", "in_progress"]);
  });

  test("jobs: draft can't be started; scheduling needs time and people; cancel needs a reason", async () => {
    const one = (await api().get("/api/jobs?q=%231").set(auth(boss))).body.jobs[0];
    const status = (s, body = {}) => api().post(`/api/jobs/${one.id}/status`).set(auth(boss)).send({ status: s, ...body });
    assert.equal((await status("in_progress")).body.error.code, "STATUS_NOT_ALLOWED");
    assert.equal((await status("scheduled")).body.error.code, "NOT_READY");
    assert.equal((await status("cancelled")).body.error.code, "REASON_REQUIRED");
    const cancelled = await status("cancelled", { reason: "Kunden ombestemte seg" });
    assert.equal(cancelled.body.job.cancelReason, "Kunden ombestemte seg");
    const back = await status("draft");
    assert.equal(back.body.job.cancelReason, undefined);
  });

  test("jobs: removing the time sends a scheduled job back to draft", async () => {
    const three = (await api().get("/api/jobs?q=%233").set(auth(boss))).body.jobs[0];
    const res = await api().patch(`/api/jobs/${three.id}`).set(auth(boss)).send({ scheduledStart: null, scheduledEnd: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.job.status, "draft");
    assert.equal(res.body.job.scheduledStart, undefined);
    const endOnly = await api().patch(`/api/jobs/${three.id}`).set(auth(boss)).send({ scheduledEnd: at(7, 10) });
    assert.equal(endOnly.status, 400);
    assert.equal((await api().patch(`/api/jobs/${three.id}`).set(auth(ola))).status, 403);
  });

  test("deleting: jobs only as draft or cancelled; customers only without jobs", async () => {
    const two = (await api().get("/api/jobs?q=%232").set(auth(boss))).body.jobs[0];
    assert.equal((await api().delete(`/api/jobs/${two.id}`).set(auth(boss))).body.error.code, "CANCEL_FIRST");
    const one = (await api().get("/api/jobs?q=%231").set(auth(boss))).body.jobs[0];
    assert.equal((await api().delete(`/api/jobs/${one.id}`).set(auth(boss))).status, 204);
    assert.equal((await api().delete(`/api/customers/${hansen.id}`).set(auth(boss))).body.error.code, "HAS_JOBS");
    const archived = await api().patch(`/api/customers/${hansen.id}`).set(auth(boss)).send({ archived: true });
    assert.equal(archived.body.customer.archived, true);
    assert.deepEqual((await api().get("/api/customers").set(auth(boss))).body.customers.map((c) => c.name), ["Berit Olsen"]);
    assert.deepEqual((await api().get("/api/customers?archived=true").set(auth(boss))).body.customers.map((c) => c.name), ["Hansen Eiendom"]);
    const detail = await api().get(`/api/customers/${hansen.id}`).set(auth(boss));
    assert.equal(detail.body.jobCount, 2);
    const berit = (await api().get("/api/customers").set(auth(boss))).body.customers[0];
    assert.equal((await api().delete(`/api/customers/${berit.id}`).set(auth(boss))).status, 204);
  });

  test("companies never see or touch each other's jobs", async () => {
    const two = (await api().get("/api/jobs?q=%232").set(auth(boss))).body.jobs[0];
    assert.equal((await api().get(`/api/jobs/${two.id}`).set(auth(other))).status, 404);
    assert.equal((await api().patch(`/api/jobs/${two.id}`).set(auth(other)).send({ title: "Mine" })).status, 404);
    assert.equal((await api().post(`/api/jobs/${two.id}/status`).set(auth(other)).send({ status: "done" })).status, 404);
    assert.deepEqual((await api().get("/api/jobs").set(auth(other))).body.jobs.map((j) => j.title), ["Ny sikringsskap"]);
  });
});
