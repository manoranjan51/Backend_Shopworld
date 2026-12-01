const test = require("node:test");
const assert = require("node:assert/strict");
const {createPasswordResetHandlers} = require("../controller/passwordresetcontroller");

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  cookies: {},
  clearedCookies: [],
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
  cookie(name, value, options) {
    this.cookies[name] = {value, options};
    return this;
  },
  clearCookie(name, options) {
    this.clearedCookies.push({name, options});
    return this;
  },
});

const createHarness = (users) => {
  const records = [];
  const sentMail = [];
  let timestamp = Date.now();
  let sequence = 0;
  let otpSequence = 0;

  const matches = (record, query) => Object.entries(query).every(([key, expected]) => {
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      if ("$gt" in expected) return record[key] > expected.$gt;
      if ("$lt" in expected) return record[key] < expected.$lt;
    }
    return record[key] === expected || record[key]?.toString() === expected?.toString();
  });

  const update = (record, changes) => {
    Object.assign(record, changes.$set || {});
    for (const key of Object.keys(changes.$unset || {})) delete record[key];
    for (const [key, increment] of Object.entries(changes.$inc || {})) {
      record[key] = (record[key] || 0) + increment;
    }
    return record;
  };

  const PasswordResetModel = {
    async findOne(query) {
      return records.find((record) => matches(record, query)) || null;
    },
    async findOneAndUpdate(query, changes, options = {}) {
      let record = records.find((item) => matches(item, query));
      if (!record && options.upsert) {
        record = {_id: `reset-${++sequence}`, ...query};
        records.push(record);
      }
      if (!record) return null;
      return update(record, changes);
    },
    async deleteOne(query) {
      const index = records.findIndex((record) => matches(record, query));
      if (index >= 0) records.splice(index, 1);
      return {deletedCount: index >= 0 ? 1 : 0};
    },
    async findOneAndDelete(query) {
      const index = records.findIndex((record) => matches(record, query));
      return index >= 0 ? records.splice(index, 1)[0] : null;
    },
    async deleteMany(query) {
      const remaining = records.filter((record) => !matches(record, query));
      const deletedCount = records.length - remaining.length;
      records.splice(0, records.length, ...remaining);
      return {deletedCount};
    },
  };

  const UserModel = {
    async findOne(query) {
      return users.find((user) => matches(user, query)) || null;
    },
    async findOneAndUpdate(query, changes) {
      const user = users.find((candidate) => matches(candidate, query));
      if (user) update(user, changes);
      return user || null;
    },
  };

  const handlers = createPasswordResetHandlers({
    UserModel,
    PasswordResetModel,
    sendMail: async (...args) => sentMail.push(args),
    hashPassword: async (password) => `hashed:${password}`,
    now: () => timestamp,
    randomInt: () => 123456 + otpSequence++,
    randomBytes: () => Buffer.alloc(32, 7),
    secret: () => "test-only-secret",
    logger: {error() {}},
  });

  return {
    handlers,
    records,
    sentMail,
    users,
    setTime(value) {
      timestamp = value;
    },
  };
};

const request = (body, cookie = "") => ({body, headers: {cookie}});
const codeFromEmail = (sentMail) => sentMail[0][2].match(/\b\d{6}\b/)[0];

test("customer recovery stores only an OTP hash and consumes the code once", async () => {
  const user = {_id: "customer-1", email: "customer@example.com", role: "user", password: "old-hash"};
  const {handlers, records, sentMail, users} = createHarness([user]);
  const body = {email: user.email, accountType: "customer"};
  const forgotResponse = makeResponse();

  await handlers.forgotPassword(request(body), forgotResponse);

  assert.equal(forgotResponse.statusCode, 202);
  assert.equal(forgotResponse.body.message, "If an account matches that email, a verification code has been sent.");
  assert.equal(sentMail.length, 1);
  assert.equal(records[0].otpHash.includes(codeFromEmail(sentMail)), false);
  assert.equal(records[0].expiresAt.getTime() - records[0].sentAt.getTime(), 5 * 60 * 1000);

  const verifiedResponse = makeResponse();
  await handlers.verifyResetOtp(request({...body, otp: codeFromEmail(sentMail)}), verifiedResponse);

  assert.equal(verifiedResponse.statusCode, 200);
  assert.deepEqual(verifiedResponse.body, {message: "Code verified. You can now choose a new password."});
  assert.equal(verifiedResponse.cookies.shopworld_customer_reset.value.length, 64);
  assert.equal(records[0].otpHash, undefined);

  const resetCookie = `shopworld_customer_reset=${verifiedResponse.cookies.shopworld_customer_reset.value}`;
  const resetResponse = makeResponse();
  await handlers.resetPassword(request({accountType: "customer", password: "new-password"}, resetCookie), resetResponse);

  assert.equal(resetResponse.statusCode, 200);
  assert.equal(users[0].password, "hashed:new-password");
  assert.equal(records.length, 0);
  assert.equal(resetResponse.clearedCookies[0].name, "shopworld_customer_reset");

  const reuseResponse = makeResponse();
  await handlers.verifyResetOtp(request({...body, otp: codeFromEmail(sentMail)}), reuseResponse);
  assert.equal(reuseResponse.statusCode, 400);
});

test("an admin recovery code cannot authorize a customer password reset", async () => {
  const adminUser = {_id: "admin-1", email: "admin@example.com", role: "admin", password: "old-admin-hash"};
  const {handlers, sentMail, users} = createHarness([adminUser]);
  const wrongFlowResponse = makeResponse();

  await handlers.forgotPassword(request({email: adminUser.email, accountType: "customer"}), wrongFlowResponse);
  assert.equal(wrongFlowResponse.statusCode, 202);
  assert.equal(sentMail.length, 0);

  await handlers.forgotPassword(request({email: adminUser.email, accountType: "admin"}), makeResponse());
  const code = codeFromEmail(sentMail);
  const wrongOtpFlow = makeResponse();
  await handlers.verifyResetOtp(request({email: adminUser.email, accountType: "customer", otp: code}), wrongOtpFlow);
  assert.equal(wrongOtpFlow.statusCode, 400);

  const verified = makeResponse();
  await handlers.verifyResetOtp(request({email: adminUser.email, accountType: "admin", otp: code}), verified);
  const adminCookie = `shopworld_admin_reset=${verified.cookies.shopworld_admin_reset.value}`;
  const customerReset = makeResponse();
  await handlers.resetPassword(request({accountType: "customer", password: "new-password"}, adminCookie), customerReset);

  assert.equal(customerReset.statusCode, 401);
  assert.equal(users[0].password, "old-admin-hash");

  const adminReset = makeResponse();
  await handlers.resetPassword(request({accountType: "admin", password: "new-password"}, adminCookie), adminReset);
  assert.equal(adminReset.statusCode, 200);
  assert.equal(users[0].password, "hashed:new-password");
});

test("a resend invalidates the previously issued code", async () => {
  const user = {_id: "customer-resend", email: "resend@example.com", role: "user"};
  const {handlers, records, sentMail, setTime} = createHarness([user]);
  const body = {email: user.email, accountType: "customer"};
  await handlers.forgotPassword(request(body), makeResponse());
  const firstCode = codeFromEmail(sentMail);
  const firstHash = records[0].otpHash;
  setTime(records[0].sentAt.getTime() + 30 * 1000);
  await handlers.resendResetOtp(request(body), makeResponse());

  assert.notEqual(records[0].otpHash, firstHash);
  assert.equal(sentMail.length, 2);

  const oldCodeResponse = makeResponse();
  await handlers.verifyResetOtp(request({...body, otp: firstCode}), oldCodeResponse);
  assert.equal(oldCodeResponse.statusCode, 400);
  assert.match(oldCodeResponse.body.message, /incorrect/);

  const newCodeResponse = makeResponse();
  await handlers.verifyResetOtp(request({...body, otp: codeFromEmail(sentMail.slice(1))}), newCodeResponse);
  assert.equal(newCodeResponse.statusCode, 200);
});

test("five incorrect OTP attempts invalidate the recovery record", async () => {
  const user = {_id: "customer-2", email: "retry@example.com", role: "user"};
  const {handlers, records, sentMail} = createHarness([user]);
  const body = {email: user.email, accountType: "customer"};
  await handlers.forgotPassword(request(body), makeResponse());

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = makeResponse();
    await handlers.verifyResetOtp(request({...body, otp: "000000"}), response);
    assert.equal(response.statusCode, 400);
    if (attempt === 5) assert.match(response.body.message, /Too many incorrect attempts/);
  }

  assert.equal(records.length, 0);
  assert.equal(sentMail.length, 1);
});

test("unregistered emails receive the same generic forgot-password response", async () => {
  const {handlers, sentMail, records} = createHarness([]);
  const response = makeResponse();

  await handlers.forgotPassword(request({email: "nobody@example.com", accountType: "customer"}), response);

  assert.equal(response.statusCode, 202);
  assert.equal(response.body.message, "If an account matches that email, a verification code has been sent.");
  assert.equal(sentMail.length, 0);
  assert.equal(records.length, 0);
});

test("expired OTPs are rejected", async () => {
  const user = {_id: "customer-3", email: "expired@example.com", role: "user"};
  const {handlers, records, sentMail, setTime} = createHarness([user]);
  const body = {email: user.email, accountType: "customer"};
  await handlers.forgotPassword(request(body), makeResponse());
  setTime(records[0].expiresAt.getTime());

  const response = makeResponse();
  await handlers.verifyResetOtp(request({...body, otp: codeFromEmail(sentMail)}), response);

  assert.equal(response.statusCode, 400);
  assert.equal(records.length, 0);
});
