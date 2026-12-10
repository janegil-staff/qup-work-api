// test/http.test.js
// The HTTP layer without a database: validation, sign-in checks, errors and headers.

import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../src/app.js";

const app = createApp();

test("health says when the database is down", async () => {
  const res = await request(app).get("/api/health");
  assert.equal(res.status, 503);
  assert.equal(res.body.db, "disconnected");
});

test("unknown routes and bad JSON answer in the same error shape", async () => {
  const nf = await request(app).get("/api/nope");
  assert.equal(nf.status, 404);
  assert.equal(nf.body.error.code, "ROUTE_NOT_FOUND");
  const bad = await request(app).post("/api/auth/login").set("content-type", "application/json").send("{oops");
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, "INVALID_JSON");
});

test("register and login check their input before touching the database", async () => {
  const reg = await request(app).post("/api/auth/register").send({ companyName: "", email: "x", password: "1" });
  assert.equal(reg.status, 400);
  assert.equal(reg.body.error.code, "INVALID_INPUT");
  assert.deepEqual(reg.body.error.details.map((d) => d.path).sort(), ["companyName", "email", "name", "password"]);
  const login = await request(app).post("/api/auth/login").send({});
  assert.equal(login.status, 400);
  const invite = await request(app).post("/api/auth/accept-invite").send({ token: "short", password: "longenough" });
  assert.equal(invite.status, 400);
});

test("protected routes need a valid access token", async () => {
  for (const [method, path] of [["get", "/api/me"], ["get", "/api/users"], ["get", "/api/company"], ["post", "/api/auth/logout"], ["post", "/api/users/invite"]]) {
    const none = await request(app)[method](path);
    assert.equal(none.status, 401, path);
    assert.equal(none.body.error.code, "UNAUTHORIZED");
    const junk = await request(app)[method](path).set("authorization", "Bearer not.a.token");
    assert.equal(junk.status, 401, path);
  }
});

test("security headers are set and Express is not announced", async () => {
  const res = await request(app).get("/");
  assert.equal(res.status, 200);
  assert.equal(res.headers["x-powered-by"], undefined);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.ok(res.headers["strict-transport-security"]);
});
