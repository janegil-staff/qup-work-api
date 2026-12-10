// test/db.test.js
// The whole flow: register, sign in, invite, roles, tokens and keeping companies apart.
// With MONGODB_URI set it runs against a real MongoDB, e.g.
//   MONGODB_URI="mongodb://127.0.0.1:27017" npm test
// using a new database named qupwork_test_<time> that is dropped afterwards.
// Without it, it runs against an in-memory stand-in for the same Mongoose calls.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDb } from "../src/config/db.js";
import { Company } from "../src/models/Company.js";
import { User } from "../src/models/User.js";
import { useFakeModels } from "./helpers/fakeModels.js";
import { settled } from "../src/utils/background.js";

const uri = process.env.MONGODB_URI;

describe(uri ? "with MongoDB" : "with the in-memory stand-in", () => {
  const app = createApp();
  const api = () => request(app);
  const auth = (token) => ({ authorization: `Bearer ${token}` });
  let owner;

  before(async () => {
    if (!uri) {
      useFakeModels([Company, User], { User: ["email"], Company: ["orgNumber"] });
      return;
    }
    const url = new URL(uri);
    url.pathname = `/qupwork_test_${Date.now()}`;
    await connectDb(url.toString());
  });
  after(async () => {
    await settled(); // emails and push still on their way
    if (!uri) return;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test("register a company: owner, tokens and the company", async () => {
    const res = await api()
      .post("/api/auth/register")
      .send({ companyName: "Rør & Varme AS", orgNumber: "923 609 016", name: "Kari Nordmann", email: "Kari@Example.no", password: "longenough1" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.user.role, "owner");
    assert.equal(res.body.user.email, "kari@example.no");
    assert.equal(res.body.user.passwordHash, undefined);
    assert.equal(res.body.company.orgNumber, "923609016");
    assert.ok(res.body.accessToken && res.body.refreshToken);
    owner = res.body;
  });

  test("the same email or org number can't register twice", async () => {
    const again = await api().post("/api/auth/register").send({ companyName: "X", name: "Y", email: "kari@example.no", password: "longenough1" });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "EMAIL_IN_USE");
    const org = await api().post("/api/auth/register").send({ companyName: "X", orgNumber: "923609016", name: "Y", email: "other@example.no", password: "longenough1" });
    assert.equal(org.body.error.code, "ORG_NUMBER_IN_USE");
  });

  test("login, wrong password, me", async () => {
    const wrong = await api().post("/api/auth/login").send({ email: "kari@example.no", password: "nope-nope" });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, "WRONG_LOGIN");
    const unknown = await api().post("/api/auth/login").send({ email: "nobody@example.no", password: "nope-nope" });
    assert.equal(unknown.body.error.code, "WRONG_LOGIN");
    const ok = await api().post("/api/auth/login").send({ email: "KARI@example.no", password: "longenough1" });
    assert.equal(ok.status, 200);
    const me = await api().get("/api/me").set(auth(ok.body.accessToken));
    assert.equal(me.body.user.name, "Kari Nordmann");
    assert.equal(me.body.company.name, "Rør & Varme AS");
    owner = ok.body;
  });

  test("invite a worker, who accepts and signs in", async () => {
    const inv = await api().post("/api/users/invite").set(auth(owner.accessToken)).send({ name: "Ola", email: "ola@example.no", role: "worker" });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    assert.equal(inv.body.user.status, "invited");
    const noLogin = await api().post("/api/auth/login").send({ email: "ola@example.no", password: "anything1" });
    assert.equal(noLogin.status, 401);
    const accepted = await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: "olapassword" });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.user.status, "active");
    assert.equal(accepted.body.user.role, "worker");
    const reuse = await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: "olapassword" });
    assert.equal(reuse.body.error.code, "INVITE_INVALID");
    const login = await api().post("/api/auth/login").send({ email: "ola@example.no", password: "olapassword" });
    assert.equal(login.status, 200);
  });

  test("a worker can see colleagues but not invite or change anyone", async () => {
    const ola = (await api().post("/api/auth/login").send({ email: "ola@example.no", password: "olapassword" })).body;
    const list = await api().get("/api/users").set(auth(ola.accessToken));
    assert.equal(list.body.users.length, 2);
    const inv = await api().post("/api/users/invite").set(auth(ola.accessToken)).send({ name: "Z", email: "z@example.no", role: "worker" });
    assert.equal(inv.status, 403);
    const patch = await api().patch(`/api/users/${owner.user.id}`).set(auth(ola.accessToken)).send({ role: "worker" });
    assert.equal(patch.status, 403);
    const company = await api().patch("/api/company").set(auth(ola.accessToken)).send({ name: "Mine now" });
    assert.equal(company.status, 403);
  });

  test("the owner changes a role; the old tokens stop working at once", async () => {
    const ola = (await api().post("/api/auth/login").send({ email: "ola@example.no", password: "olapassword" })).body;
    const res = await api().patch(`/api/users/${ola.user.id}`).set(auth(owner.accessToken)).send({ role: "office" });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.role, "office");
    assert.equal((await api().get("/api/me").set(auth(ola.accessToken))).status, 401);
    assert.equal((await api().post("/api/auth/refresh").send({ refreshToken: ola.refreshToken })).status, 401);
  });

  test("the last owner can't be demoted or disabled, and nobody changes their own role", async () => {
    const self = await api().patch(`/api/users/${owner.user.id}`).set(auth(owner.accessToken)).send({ role: "worker" });
    assert.equal(self.body.error.code, "CANNOT_CHANGE_SELF");
    // a second owner tries to demote the first while the first is the only other owner
    const inv = await api().post("/api/users/invite").set(auth(owner.accessToken)).send({ name: "Per", email: "per@example.no", role: "office" });
    const per = (await api().post("/api/auth/accept-invite").send({ token: inv.body.inviteToken, password: "perpassword" })).body;
    await api().patch(`/api/users/${per.user.id}`).set(auth(owner.accessToken)).send({ role: "owner" });
    const perOwner = (await api().post("/api/auth/login").send({ email: "per@example.no", password: "perpassword" })).body;
    const demote = await api().patch(`/api/users/${owner.user.id}`).set(auth(perOwner.accessToken)).send({ role: "office" });
    assert.equal(demote.status, 200); // two owners: allowed
    const kari = (await api().post("/api/auth/login").send({ email: "kari@example.no", password: "longenough1" })).body;
    const last = await api().patch(`/api/users/${perOwner.user.id}`).set(auth(perOwner.accessToken)).send({ status: "disabled" });
    assert.equal(last.body.error.code, "CANNOT_CHANGE_SELF");
    const byOffice = await api().patch(`/api/users/${perOwner.user.id}`).set(auth(kari.accessToken)).send({ status: "disabled" });
    assert.equal(byOffice.status, 403); // Kari is office now
  });

  test("refresh and logout", async () => {
    const s = (await api().post("/api/auth/login").send({ email: "per@example.no", password: "perpassword" })).body;
    const r = await api().post("/api/auth/refresh").send({ refreshToken: s.refreshToken });
    assert.equal(r.status, 200);
    assert.equal((await api().post("/api/auth/refresh").send({ refreshToken: s.accessToken })).status, 401); // wrong kind
    assert.equal((await api().post("/api/auth/logout").set(auth(r.body.accessToken))).status, 204);
    assert.equal((await api().get("/api/me").set(auth(r.body.accessToken))).status, 401);
    assert.equal((await api().post("/api/auth/refresh").send({ refreshToken: r.body.refreshToken })).status, 401);
  });

  test("companies never see each other's people", async () => {
    const other = (await api().post("/api/auth/register").send({ companyName: "Elektro AS", name: "Ali", email: "ali@example.no", password: "alipassword" })).body;
    const list = await api().get("/api/users").set(auth(other.accessToken));
    assert.deepEqual(list.body.users.map((u) => u.email), ["ali@example.no"]);
    const peek = await api().get(`/api/users/${owner.user.id}`).set(auth(other.accessToken));
    assert.equal(peek.status, 404);
    const change = await api().patch(`/api/users/${owner.user.id}`).set(auth(other.accessToken)).send({ status: "disabled" });
    assert.equal(change.status, 404);
  });

  test("company details: owner can change them; org number checked", async () => {
    const per = (await api().post("/api/auth/login").send({ email: "per@example.no", password: "perpassword" })).body;
    const bad = await api().patch("/api/company").set(auth(per.accessToken)).send({ orgNumber: "123456789" });
    assert.equal(bad.status, 400);
    const ok = await api().patch("/api/company").set(auth(per.accessToken)).send({ phone: "+47 22 00 00 00", address: { city: "Oslo" } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.company.address.city, "Oslo");
  });

  test("invites: reinvite gives a new link; deleting works only before accepting", async () => {
    const per = (await api().post("/api/auth/login").send({ email: "per@example.no", password: "perpassword" })).body;
    const inv = (await api().post("/api/users/invite").set(auth(per.accessToken)).send({ name: "Siv", email: "siv@example.no", role: "worker" })).body;
    const again = await api().post(`/api/users/${inv.user.id}/reinvite`).set(auth(per.accessToken));
    assert.notEqual(again.body.inviteToken, inv.inviteToken);
    const old = await api().post("/api/auth/accept-invite").send({ token: inv.inviteToken, password: "sivpassword" });
    assert.equal(old.body.error.code, "INVITE_INVALID");
    assert.equal((await api().delete(`/api/users/${inv.user.id}`).set(auth(per.accessToken))).status, 204);
    const kari = (await api().get("/api/users").set(auth(per.accessToken))).body.users.find((u) => u.email === "kari@example.no");
    const del = await api().delete(`/api/users/${kari.id}`).set(auth(per.accessToken));
    assert.equal(del.body.error.code, "USE_DISABLE");
  });
});
