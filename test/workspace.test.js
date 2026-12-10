// test/workspace.test.js
// A job's workspace, end to end with real fieldsync phones: offline writes, syncing,
// merging edits from two devices, refused values, who may sync, and locked jobs.
// Like db.test.js: a real MongoDB with MONGODB_URI set, otherwise in-memory stand-ins.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import mongoose from "mongoose";
import { createReplica, createSync, memoryStorage } from "fieldsync";
import { memoryServerStore } from "fieldsync/server";
import { createApp } from "../src/app.js";
import { connectDb } from "../src/config/db.js";
import { useSyncStore } from "../src/config/sync.js";
import { Company } from "../src/models/Company.js";
import { User } from "../src/models/User.js";
import { Customer } from "../src/models/Customer.js";
import { Job } from "../src/models/Job.js";
import { Counter } from "../src/models/Counter.js";
import { workspaceProblem } from "../src/utils/workspace.js";
import { signParams } from "../src/utils/cloudinary.js";
import { env } from "../src/config/env.js";
import { pdfText } from "./helpers/pdfText.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { settled } from "../src/utils/background.js";

const uri = process.env.MONGODB_URI;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a 1×1 PNG, standing in for a drawn signature
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("Cloudinary signatures: sorted parameters, then the secret, SHA-1", () => {
  const expected = crypto.createHash("sha1").update("folder=qupwork/jobs/1&timestamp=1700000000s3cret").digest("hex");
  assert.equal(signParams({ timestamp: 1700000000, folder: "qupwork/jobs/1", empty: "" }, "s3cret"), expected);
});

test("workspace fields are checked one by one", () => {
  assert.equal(workspaceProblem({ collection: "hours", fields: { user: "64b000000000000000000001", date: "2027-01-05", minutes: 90 } }), null);
  assert.equal(workspaceProblem({ collection: "hours", fields: { minutes: 2000 } }), "hours.minutes must be from 1 to 1440");
  assert.equal(workspaceProblem({ collection: "hours", fields: { minutes: 1.5 } }), "hours.minutes must be a whole number");
  assert.equal(workspaceProblem({ collection: "hours", fields: { date: "2027-02-30" } }), "hours.date must be a real date");
  assert.equal(workspaceProblem({ collection: "checklist", fields: { text: "  " } }), "checklist.text is required");
  assert.equal(workspaceProblem({ collection: "checklist", fields: { done: "yes" } }), "checklist.done must be true or false");
  assert.equal(workspaceProblem({ collection: "checklist", fields: { doneBy: null, doneAt: null } }), null);
  assert.equal(workspaceProblem({ collection: "materials", fields: { price: 10 } }), "materials: unknown field price");
  assert.equal(workspaceProblem({ collection: "videos", fields: {} }), "unknown collection videos");
});

describe(uri ? "job workspace with MongoDB" : "job workspace with the in-memory stand-ins", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (s) => ({ authorization: `Bearer ${s.accessToken}` });
  let kari; // owner
  let ola; // worker on the job
  let siv; // worker, not on the job
  let other; // another company
  let job;

  /** A phone (or the office's browser) with its own storage, syncing one job's workspace. */
  async function device(session, jobId = job.id) {
    const replica = await createReplica({ storage: memoryStorage(), key: `job:${jobId}` });
    const sync = createSync({
      queue: replica.queue,
      send: async (ops) => {
        const res = await api().post(`/api/jobs/${jobId}/sync`).set(auth(session)).send({ ops });
        if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
        return res.body.results;
      },
      pull: () =>
        replica.pull(async (cursor) => {
          const res = await api().get(`/api/jobs/${jobId}/changes?since=${cursor ?? ""}`).set(auth(session));
          if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
          return res.body;
        }),
    });
    return { replica, sync };
  }

  const workspace = async (session = kari, jobId = job.id) => (await api().get(`/api/jobs/${jobId}/workspace`).set(auth(session))).body.workspace;

  before(async () => {
    if (!uri) {
      useFakeModels([Company, User, Customer, Job, Counter], { User: ["email"], Company: ["orgNumber"], Job: [["company", "number"]], Counter: [["company", "key"]] });
      useSyncStore(memoryServerStore());
    } else {
      const url = new URL(uri);
      url.pathname = `/qupwork_test_ws_${Date.now()}`;
      await connectDb(url.toString());
    }
    kari = (await api().post("/api/auth/register").send({ companyName: "Rør & Varme AS", name: "Kari", email: "kari@ws.no", password: "longenough1" })).body;
    other = (await api().post("/api/auth/register").send({ companyName: "Elektro AS", name: "Ali", email: "ali@ws.no", password: "longenough1" })).body;
    const worker = async (name, email) => {
      const inv = await api().post("/api/users/invite").set(auth(kari)).send({ name, email, role: "worker" });
      return (await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: `${name}-password` })).body;
    };
    ola = await worker("Ola", "ola@ws.no");
    siv = await worker("Siv", "siv@ws.no");
    const customer = (await api().post("/api/customers").set(auth(kari)).send({ name: "Hansen" })).body.customer;
    job = (
      await api()
        .post("/api/jobs")
        .set(auth(kari))
        .send({ title: "Nytt bad", customer: customer.id, scheduledStart: "2027-01-05T07:00:00Z", scheduledEnd: "2027-01-05T15:00:00Z", assignees: [ola.user.id] })
    ).body.job;
  });
  after(async () => {
    await settled(); // emails and push still on their way
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("the office writes a checklist; the worker's phone gets it", async () => {
    const office = await device(kari);
    await office.replica.put("checklist", "c1", { text: "Rive gamle fliser", done: false, order: 1 });
    await office.replica.put("checklist", "c2", { text: "Membran", done: false, order: 2 });
    await office.sync.run();
    const phone = await device(ola);
    await phone.sync.run();
    assert.deepEqual(phone.replica.all("checklist").map((c) => c.text).sort(), ["Membran", "Rive gamle fliser"]);
  });

  test("the worker logs hours, materials and a note offline, then syncs", async () => {
    const phone = await device(ola);
    await phone.sync.run();
    phone.sync.setOnline(false);
    await phone.replica.put("checklist", "c1", { done: true, doneBy: ola.user.id, doneAt: "2027-01-05T09:00:00Z" });
    await phone.replica.put("hours", "h1", { user: ola.user.id, date: "2027-01-05", minutes: 240 });
    await phone.replica.put("hours", "h2", { user: ola.user.id, date: "2027-01-06", minutes: 90, note: "Fuging" });
    await phone.replica.put("materials", "m1", { name: "Flislim", quantity: 3, unit: "sekk" });
    await phone.replica.put("notes", "n1", { text: "Rør bak veggen var rustne", author: ola.user.id, createdAt: "2027-01-05T10:00:00Z" });
    assert.equal((await workspace()).hours.totalMinutes, 0); // nothing has left the phone yet
    phone.sync.setOnline(true);
    await phone.sync.run();
    assert.equal(phone.sync.status().queue.total, 0);

    const ws = await workspace();
    assert.deepEqual(ws.checklist.map((c) => [c.text, c.done]), [["Rive gamle fliser", true], ["Membran", false]]);
    assert.deepEqual(ws.checklist[0].doneBy, { id: ola.user.id, name: "Ola" });
    assert.equal(ws.checklistDone, 1);
    assert.equal(ws.hours.totalMinutes, 330);
    assert.deepEqual(ws.hours.byUser, [{ user: { id: ola.user.id, name: "Ola" }, minutes: 330 }]);
    assert.deepEqual(ws.materials.map((m) => `${m.quantity} ${m.unit} ${m.name}`), ["3 sekk Flislim"]);
    assert.equal(ws.notes[0].author.name, "Ola");
  });

  test("two devices edit the same item offline: both edits survive", async () => {
    const phone = await device(ola);
    const office = await device(kari);
    await Promise.all([phone.sync.run(), office.sync.run()]);
    phone.sync.setOnline(false);
    office.sync.setOnline(false);
    await phone.replica.put("materials", "m1", { quantity: 4 });
    await wait(3);
    await office.replica.put("materials", "m1", { name: "Flislim, hvit" });
    phone.sync.setOnline(true);
    office.sync.setOnline(true);
    await phone.sync.run();
    await office.sync.run();
    await phone.sync.run();
    const expected = { id: "m1", name: "Flislim, hvit", quantity: 4, unit: "sekk" };
    assert.deepEqual((await workspace()).materials, [expected]);
    assert.deepEqual(phone.replica.all("materials"), [expected]);
    assert.deepEqual(office.replica.all("materials"), [expected]);
  });

  test("a deleted record disappears everywhere", async () => {
    const phone = await device(ola);
    await phone.sync.run();
    await phone.replica.remove("hours", "h2");
    await phone.sync.run();
    assert.equal((await workspace()).hours.totalMinutes, 240);
  });

  test("an impossible value is refused and parked on the phone", async () => {
    const phone = await device(ola);
    await phone.replica.put("hours", "h3", { user: ola.user.id, date: "2027-01-07", minutes: 2000 });
    const run = await phone.sync.run();
    assert.equal(run.parked, 1);
    assert.equal(phone.sync.status().queue.failed, 1);
    assert.equal((await workspace()).hours.entries.length, 1);
  });

  test("only people who can see the job can sync it", async () => {
    const ops = [{ opId: "x1", type: "update", collection: "notes", id: "n9", data: { fields: { text: "hei" }, stamps: { text: "0" } } }];
    assert.equal((await api().post(`/api/jobs/${job.id}/sync`).set(auth(siv)).send({ ops })).status, 404);
    assert.equal((await api().get(`/api/jobs/${job.id}/changes`).set(auth(siv))).status, 404);
    assert.equal((await api().get(`/api/jobs/${job.id}/workspace`).set(auth(other))).status, 404);
    assert.equal((await api().get(`/api/jobs/${job.id}/changes`).set(auth(other))).status, 404);
    assert.equal((await api().get(`/api/jobs/${job.id}/changes`)).status, 401);
  });

  test("bad sync requests get a 400", async () => {
    const notList = await api().post(`/api/jobs/${job.id}/sync`).set(auth(ola)).send({ ops: "nope" });
    assert.equal(notList.status, 400);
    assert.equal(notList.body.error.code, "INVALID_SYNC");
    const badCursor = await api().get(`/api/jobs/${job.id}/changes?since=abc`).set(auth(ola));
    assert.equal(badCursor.body.error.code, "INVALID_SYNC");
  });

  test("each job has its own workspace", async () => {
    const second = (
      await api().post("/api/jobs").set(auth(kari)).send({ title: "Service", customer: job.customer.id, scheduledStart: "2027-02-01T07:00:00Z", assignees: [ola.user.id] })
    ).body.job;
    const page = await api().get(`/api/jobs/${second.id}/changes`).set(auth(ola));
    assert.deepEqual(page.body.changes, []);
    assert.deepEqual((await workspace(kari, second.id)).checklist, []);
  });

  test("photos: a signed upload into the job's own folder", async () => {
    const off = await api().post(`/api/jobs/${job.id}/photos/sign`).set(auth(ola));
    assert.equal(off.status, 503);
    assert.equal(off.body.error.code, "PHOTOS_NOT_SET_UP");
    Object.assign(env, { CLOUDINARY_CLOUD_NAME: "qup", CLOUDINARY_API_KEY: "123", CLOUDINARY_API_SECRET: "s3cret" });
    const res = await api().post(`/api/jobs/${job.id}/photos/sign`).set(auth(ola));
    assert.equal(res.status, 200);
    assert.equal(res.body.uploadUrl, "https://api.cloudinary.com/v1_1/qup/image/upload");
    const { folder, timestamp, api_key, signature } = res.body.fields;
    assert.equal(folder, `qupwork/jobs/${job.id}`);
    assert.equal(api_key, "123");
    assert.equal(signature, signParams({ folder, timestamp }, "s3cret"));
    assert.equal((await api().post(`/api/jobs/${job.id}/photos/sign`).set(auth(siv))).status, 404);

    // after the upload, the phone saves what Cloudinary answered
    const phone = await device(ola);
    await phone.replica.put("photos", "p1", { publicId: `${folder}/rør-bak-vegg`.replace("ø", "o"), caption: "Rør bak veggen", takenBy: ola.user.id, takenAt: "2027-01-05T10:00:00Z" });
    await phone.replica.put("photos", "p2", { publicId: "qupwork/jobs/64b000000000000000000001/not-ours" });
    const run = await phone.sync.run();
    assert.equal(run.parked, 1);
    const [photo, ...rest] = (await workspace()).photos;
    assert.equal(rest.length, 0);
    assert.equal(photo.url, `https://res.cloudinary.com/qup/image/upload/${folder}/ror-bak-vegg`);
    assert.equal(photo.thumbUrl, `https://res.cloudinary.com/qup/image/upload/c_fill,w_400,h_400/${folder}/ror-bak-vegg`);
    assert.equal(photo.takenBy.name, "Ola");
  });

  test("the customer signs on the phone", async () => {
    const phone = await device(ola);
    await phone.replica.put("signature", "other", { signedBy: "Per" });
    await phone.replica.put("signature", "customer", { image: PNG, signedBy: "Per Hansen", signedAt: "2027-01-06T14:00:00Z", collectedBy: ola.user.id });
    const run = await phone.sync.run();
    assert.equal(run.parked, 1); // only the record "customer" is a signature
    const { signature } = await workspace();
    assert.equal(signature.signedBy, "Per Hansen");
    assert.equal(signature.collectedBy.name, "Ola");
    assert.equal(signature.image, PNG);
  });

  test("the job report as a PDF, in Norwegian or English", async () => {
    const res = await api().get(`/api/jobs/${job.id}/report.pdf`).set(auth(ola)).buffer(true).parse((r, done) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c)).on("end", () => done(null, Buffer.concat(chunks)));
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers["content-type"], "application/pdf");
    assert.match(res.headers["content-disposition"], /job-1\.pdf/);
    assert.equal(res.body.subarray(0, 5).toString(), "%PDF-");
    const text = pdfText(res.body);
    for (const part of ["Arbeidsrapport", "Rør & Varme AS", "#1 Nytt bad", "Hansen", "Sjekkliste (1/2)", "[x]", "Rive gamle fliser", "Flislim, hvit", "4:00", "Rør bak veggen var rustne", "1 bilde tatt på jobben.", "Signert av Per Hansen", "Side 1 av"]) {
      assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
    }
    const en = pdfText((await api().get(`/api/jobs/${job.id}/report.pdf?lang=en`).set(auth(kari)).buffer(true).parse((r, done) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c)).on("end", () => done(null, Buffer.concat(chunks)));
    })).body);
    assert.ok(en.includes("Job report") && en.includes("Signed by Per Hansen"), en);
    assert.equal((await api().get(`/api/jobs/${job.id}/report.pdf?lang=xx`).set(auth(kari))).status, 400);
    assert.equal((await api().get(`/api/jobs/${job.id}/report.pdf`).set(auth(siv))).status, 404);
  });

  test("an invoiced job is locked: changes are parked, not retried", async () => {
    await Job.updateOne({ _id: job.id }, { $set: { status: "invoiced" } });
    const phone = await device(ola);
    await phone.replica.put("notes", "n2", { text: "For sent", author: ola.user.id, createdAt: "2027-01-08T10:00:00Z" });
    const run = await phone.sync.run();
    assert.equal(run.parked, 1);
    assert.match(phone.replica.queue.list()[0].lastError, /JOB_LOCKED/);
    assert.equal((await workspace()).notes.length, 1);
    assert.equal((await api().post(`/api/jobs/${job.id}/photos/sign`).set(auth(ola))).body.error.code, "JOB_LOCKED");
  });
});
