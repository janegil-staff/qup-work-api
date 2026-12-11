// test/unit.test.js
// Parts that need no database.

import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeOrgNumber } from "../src/utils/orgNumber.js";
import { hashToken, randomToken, signAccessToken, signRefreshToken, verifyToken } from "../src/utils/tokens.js";
import { inviteSchema, registerCompanySchema, updateUserSchema } from "../src/validation/schemas.js";
import { requireRole } from "../src/middleware/auth.js";
import { HttpError } from "../src/utils/httpError.js";

test("organisation numbers: MOD11 check digit, spaces allowed", () => {
  assert.equal(normalizeOrgNumber("923 609 016"), "923609016"); // Equinor
  assert.equal(normalizeOrgNumber("974760673"), "974760673"); // Brønnøysundregistrene
  assert.equal(normalizeOrgNumber("923609017"), null); // wrong check digit
  assert.equal(normalizeOrgNumber("12345678"), null);
  assert.equal(normalizeOrgNumber("abcdefghi"), null);
  assert.equal(normalizeOrgNumber(null), null);
});

test("tokens: access and refresh are not interchangeable", () => {
  const user = { _id: "64b000000000000000000001", company: "64b000000000000000000002", role: "worker", tokenVersion: 3 };
  const access = signAccessToken(user);
  const refresh = signRefreshToken(user);
  assert.deepEqual(
    (({ sub, cid, role, v }) => ({ sub, cid, role, v }))(verifyToken(access, "access")),
    { sub: user._id, cid: user.company, role: "worker", v: 3 },
  );
  assert.equal(verifyToken(access, "refresh"), null);
  assert.equal(verifyToken(refresh, "access"), null);
  assert.equal(verifyToken(refresh, "refresh").v, 3);
  assert.equal(verifyToken(access + "x", "access"), null);
  assert.equal(verifyToken("nonsense", "access"), null);
});

test("invite tokens: random, stored only as a hash", () => {
  const a = randomToken();
  const b = randomToken();
  assert.notEqual(a.token, b.token);
  assert.equal(a.hash, hashToken(a.token));
  assert.match(a.token, /^[A-Za-z0-9_-]{43}$/);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
});

test("register: lower-cases email, normalises the org number, lists every problem", () => {
  const ok = registerCompanySchema.parse({ companyName: "Rør & Varme AS", orgNumber: "923 609 016", name: "Kari", email: " Kari@Example.NO ", password: "longenough" });
  assert.equal(ok.email, "kari@example.no");
  assert.equal(ok.orgNumber, "923609016");
  assert.equal(registerCompanySchema.parse({ companyName: "X", orgNumber: "", name: "K", email: "k@x.no", password: "longenough" }).orgNumber, undefined);
  const bad = registerCompanySchema.safeParse({ companyName: "", orgNumber: "123", email: "nope", password: "short" });
  assert.equal(bad.success, false);
  assert.deepEqual(bad.error.issues.map((i) => i.path.join(".")).sort(), ["companyName", "email", "name", "orgNumber", "password"]);
});

test("invites can't make owners; updates must change something", () => {
  assert.equal(inviteSchema.safeParse({ name: "A", email: "a@b.no", role: "owner" }).success, false);
  assert.equal(inviteSchema.safeParse({ name: "A", email: "a@b.no", role: "worker" }).success, true);
  assert.equal(updateUserSchema.safeParse({}).success, false);
  assert.equal(updateUserSchema.safeParse({ status: "invited" }).success, false);
  assert.equal(updateUserSchema.safeParse({ role: "office" }).success, true);
});

test("requireRole", () => {
  const run = (user, ...roles) => {
    let result;
    requireRole(...roles)({ user }, {}, (err) => (result = err));
    return result;
  };
  assert.equal(run({ role: "owner" }, "owner"), undefined);
  assert.equal(run({ role: "worker" }, "owner", "office").status, 403);
  assert.equal(run(undefined, "owner").status, 401);
  assert.ok(run({ role: "worker" }, "owner") instanceof HttpError);
});

test("rate limits: a visitor IP from the website counts only with the website's key", async () => {
  const { clientIp } = await import("../src/middleware/rateLimits.js");
  const { env } = await import("../src/config/env.js");
  const req = (headers, ip = "10.0.0.5") => ({ ip, get: (name) => headers[name.toLowerCase()] });
  const before = env.WEB_SERVER_KEY;
  env.WEB_SERVER_KEY = "k".repeat(40);
  try {
    assert.equal(clientIp(req({ "x-qupwork-client-ip": "84.210.1.2", "x-qupwork-web-key": "k".repeat(40) })), "84.210.1.2");
    assert.equal(clientIp(req({ "x-qupwork-client-ip": "2a01:79c::1", "x-qupwork-web-key": "k".repeat(40) })), "2a01:79c::1");
    assert.equal(clientIp(req({ "x-qupwork-client-ip": "84.210.1.2", "x-qupwork-web-key": "wrong" })), "10.0.0.5");
    assert.equal(clientIp(req({ "x-qupwork-client-ip": "84.210.1.2" })), "10.0.0.5");
    assert.equal(clientIp(req({ "x-qupwork-client-ip": "not-an-ip", "x-qupwork-web-key": "k".repeat(40) })), "10.0.0.5");
    env.WEB_SERVER_KEY = "";
    assert.equal(clientIp(req({ "x-qupwork-client-ip": "84.210.1.2", "x-qupwork-web-key": "" })), "10.0.0.5");
  } finally {
    env.WEB_SERVER_KEY = before;
  }
});
