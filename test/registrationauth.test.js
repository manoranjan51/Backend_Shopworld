const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const User = require("../model/Usermodel");
const {
  registerUser,
  verifyRegistrationOtp,
  resendRegistrationOtp,
  loginUser,
} = require("../controller/authcontroller");

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const makeUserQuery = (user) => {
  const query = Promise.resolve(user);
  query.select = async () => user;
  return query;
};

const hashOtp = (otp) => crypto.createHash("sha256").update(otp).digest("hex");

const originalFindOne = User.findOne;
const originalCreate = User.create;
const originalDeleteOne = User.deleteOne;
const originalFetch = global.fetch;
const originalJwtSecret = process.env.JWT_SECRET;
const originalBrevoApiKey = process.env.BREVO_API_KEY;
const originalBrevoSenderEmail = process.env.BREVO_SENDER_EMAIL;
let deliveredEmail;

test.beforeEach(() => {
  deliveredEmail = null;
  process.env.JWT_SECRET = "test-registration-secret";
  process.env.BREVO_API_KEY = "test-brevo-key";
  process.env.BREVO_SENDER_EMAIL = "shop@example.com";
  global.fetch = async (_url, options) => {
    deliveredEmail = JSON.parse(options.body);
    return {ok: true, text: async () => ""};
  };
});

test.afterEach(() => {
  User.findOne = originalFindOne;
  User.create = originalCreate;
  User.deleteOne = originalDeleteOne;
  global.fetch = originalFetch;
  for (const [key, value] of [
    ["JWT_SECRET", originalJwtSecret],
    ["BREVO_API_KEY", originalBrevoApiKey],
    ["BREVO_SENDER_EMAIL", originalBrevoSenderEmail],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("registration normalizes email, stores a hashed OTP, and does not issue a JWT", async () => {
  let createdUser;
  User.findOne = () => makeUserQuery(null);
  User.create = async (details) => {
    createdUser = {
      ...details,
      _id: new mongoose.Types.ObjectId(),
      accountStatus: "active",
      purchaseRestricted: false,
      restrictionReason: "",
    };
    return createdUser;
  };

  const response = makeResponse();
  await registerUser({
    body: {name: "  Shopper  ", email: " Shopper@Example.COM ", password: "secret123"},
  }, response);

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.otpRequired, true);
  assert.equal(response.body.email, "shopper@example.com");
  assert.equal(response.body.token, undefined);
  assert.equal(createdUser.name, "Shopper");
  assert.equal(createdUser.role, "user");
  assert.equal(createdUser.verified, false);
  assert.equal(createdUser.registrationOtpAttempts, 0);
  assert.notEqual(createdUser.registrationOtpHash, deliveredEmail.textContent.match(/\d{6}/)[0]);
  assert.equal(
    createdUser.registrationOtpExpires.getTime() - createdUser.registrationOtpSentAt.getTime(),
    5 * 60 * 1000,
  );
  assert.equal(await bcrypt.compare("secret123", createdUser.password), true);
});

test("registration OTP verification succeeds and clears the OTP fields", async () => {
  const user = {
    _id: new mongoose.Types.ObjectId(),
    name: "Shopper",
    email: "shopper@example.com",
    role: "user",
    verified: false,
    accountStatus: "active",
    purchaseRestricted: false,
    restrictionReason: "",
    registrationOtpHash: hashOtp("123456"),
    registrationOtpExpires: new Date(Date.now() + 60_000),
    registrationOtpSentAt: new Date(),
    registrationOtpAttempts: 0,
    async save() {},
  };
  User.findOne = () => makeUserQuery(user);

  const response = makeResponse();
  await verifyRegistrationOtp({
    body: {email: " SHOPPER@example.com ", otp: "123456"},
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.verified, true);
  assert.equal(response.body.role, "user");
  assert.equal(response.body.accountStatus, "active");
  assert.equal(jwt.verify(response.body.token, process.env.JWT_SECRET).id, String(user._id));
  assert.equal(user.registrationOtpHash, undefined);
  assert.equal(user.registrationOtpExpires, undefined);
  assert.equal(user.registrationOtpSentAt, undefined);
  assert.equal(user.registrationOtpAttempts, 0);
});

test("registration OTP rejects incorrect codes after five attempts", async () => {
  const user = {
    email: "shopper@example.com",
    role: "user",
    verified: false,
    registrationOtpHash: hashOtp("123456"),
    registrationOtpExpires: new Date(Date.now() + 60_000),
    registrationOtpSentAt: new Date(),
    registrationOtpAttempts: 0,
    async save() {},
  };
  User.findOne = () => makeUserQuery(user);

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = makeResponse();
    await verifyRegistrationOtp({
      body: {email: user.email, otp: "000000"},
    }, response);
    assert.equal(response.statusCode, 400);
    assert.equal(user.verified, false);
    if (attempt < 5) assert.equal(user.registrationOtpAttempts, attempt);
  }

  assert.equal(user.registrationOtpHash, undefined);
  assert.equal(user.registrationOtpExpires, undefined);
});

test("registration OTP rejects and clears expired codes", async () => {
  const user = {
    email: "shopper@example.com",
    role: "user",
    verified: false,
    registrationOtpHash: hashOtp("123456"),
    registrationOtpExpires: new Date(Date.now() - 1),
    registrationOtpSentAt: new Date(),
    registrationOtpAttempts: 0,
    async save() {},
  };
  User.findOne = () => makeUserQuery(user);

  const response = makeResponse();
  await verifyRegistrationOtp({body: {email: user.email, otp: "123456"}}, response);

  assert.equal(response.statusCode, 400);
  assert.equal(user.verified, false);
  assert.equal(user.registrationOtpHash, undefined);
});

test("registration OTP resend enforces cooldown and never returns the OTP", async () => {
  const user = {
    email: "shopper@example.com",
    role: "user",
    verified: false,
    registrationOtpHash: hashOtp("123456"),
    registrationOtpExpires: new Date(Date.now() + 60_000),
    registrationOtpSentAt: new Date(),
    registrationOtpAttempts: 3,
    async save() {},
  };
  User.findOne = () => makeUserQuery(user);

  const limitedResponse = makeResponse();
  await resendRegistrationOtp({body: {email: user.email}}, limitedResponse);
  assert.equal(limitedResponse.statusCode, 429);
  assert.equal(deliveredEmail, null);

  user.registrationOtpSentAt = new Date(Date.now() - 31_000);
  const resendResponse = makeResponse();
  await resendRegistrationOtp({body: {email: user.email}}, resendResponse);
  assert.equal(resendResponse.statusCode, 200);
  assert.equal(resendResponse.body.otp, undefined);
  assert.equal(resendResponse.body.message.includes(deliveredEmail.textContent.match(/\d{6}/)[0]), false);
  assert.equal(user.registrationOtpAttempts, 0);
  assert.equal(
    user.registrationOtpExpires.getTime() - user.registrationOtpSentAt.getTime(),
    5 * 60 * 1000,
  );
});

test("registration OTP resend clears a failed delivery and returns an explicit error", async () => {
  const user = {
    email: "shopper@example.com",
    role: "user",
    verified: false,
    registrationOtpHash: hashOtp("123456"),
    registrationOtpExpires: new Date(Date.now() + 60_000),
    registrationOtpSentAt: new Date(Date.now() - 31_000),
    registrationOtpAttempts: 2,
    async save() {},
  };
  User.findOne = () => makeUserQuery(user);
  global.fetch = async () => {
    throw new Error("Brevo unavailable");
  };

  const response = makeResponse();
  await resendRegistrationOtp({body: {email: user.email}}, response);

  assert.equal(response.statusCode, 503);
  assert.match(response.body.message, /email delivery failed/i);
  assert.equal(user.registrationOtpHash, undefined);
  assert.equal(user.registrationOtpExpires, undefined);
  assert.equal(user.registrationOtpSentAt, undefined);
});

test("verified existing customers and admin accounts log in directly; unverified accounts are blocked", async () => {
  const adminUser = {
    _id: new mongoose.Types.ObjectId(),
    email: "admin@example.com",
    name: "Admin",
    role: "admin",
    password: await bcrypt.hash("admin-secret", 4),
    verified: true,
    accountStatus: "active",
    purchaseRestricted: false,
  };
  const customerUser = {
    ...adminUser,
    _id: new mongoose.Types.ObjectId(),
    email: "customer@example.com",
    name: "Customer",
    role: "user",
  };
  const unverifiedUser = {
    ...customerUser,
    email: "unverified@example.com",
    verified: false,
  };
  User.findOne = (query) => makeUserQuery(
    query.email === adminUser.email
      ? adminUser
      : query.email === customerUser.email
        ? customerUser
        : unverifiedUser,
  );

  const adminResponse = makeResponse();
  await loginUser({
    body: {email: " ADMIN@example.com ", password: "admin-secret"},
  }, adminResponse);
  assert.equal(adminResponse.statusCode, 200);
  assert.equal(adminResponse.body.role, "admin");
  assert.ok(adminResponse.body.token);
  assert.equal(adminResponse.body.otpRequired, undefined);

  const customerResponse = makeResponse();
  await loginUser({
    body: {email: "customer@example.com", password: "admin-secret"},
  }, customerResponse);
  assert.equal(customerResponse.statusCode, 200);
  assert.equal(customerResponse.body.role, "user");
  assert.ok(customerResponse.body.token);
  assert.equal(customerResponse.body.otpRequired, undefined);

  const unverifiedResponse = makeResponse();
  await loginUser({
    body: {email: "unverified@example.com", password: "admin-secret"},
  }, unverifiedResponse);
  assert.equal(unverifiedResponse.statusCode, 403);
  assert.match(unverifiedResponse.body.message, /verify your email/i);
});
