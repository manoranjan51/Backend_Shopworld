const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const User = require("../model/Usermodel");
const {protect, requirePurchaseAllowed} = require("../middleware/authmiddleware");
const {admin} = require("../middleware/adminmiddleware");
const {
  loginUser,
  verifyLoginOtp,
  updateUserStatus,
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

const stubUserFindById = (userRecord) => {
  const original = User.findById;
  User.findById = () => ({
    select: async () => userRecord,
  });
  return () => {
    User.findById = original;
  };
};

test("protect rejects existing JWT when user is suspended in database", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-key";
  const userId = new mongoose.Types.ObjectId();
  const token = jwt.sign({id: userId}, process.env.JWT_SECRET, {expiresIn: "1d"});
  const restore = stubUserFindById({
    _id: userId,
    role: "user",
    accountStatus: "suspended",
    restrictionReason: "Repeated payment chargebacks",
  });

  try {
    const req = {headers: {authorization: `Bearer ${token}`}};
    const res = makeResponse();
    let nextCalled = false;
    await protect(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /suspended/i);
    assert.match(res.body.message, /Repeated payment chargebacks/);
  } finally {
    restore();
  }
});

test("protect allows active and restricted users with valid JWT", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-key";
  const userId = new mongoose.Types.ObjectId();
  const token = jwt.sign({id: userId}, process.env.JWT_SECRET, {expiresIn: "1d"});

  for (const accountStatus of ["active", "restricted"]) {
    const restore = stubUserFindById({
      _id: userId,
      role: "user",
      accountStatus,
      purchaseRestricted: accountStatus === "restricted",
    });
    try {
      const req = {headers: {authorization: `Bearer ${token}`}};
      const res = makeResponse();
      let nextCalled = false;
      await protect(req, res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
      assert.equal(req.user.accountStatus, accountStatus);
    } finally {
      restore();
    }
  }
});

test("requirePurchaseAllowed blocks suspended and purchase-restricted users, allows active users", () => {
  const blockedRestricted = makeResponse();
  let nextCalled = false;
  requirePurchaseAllowed(
    {user: {_id: "1", accountStatus: "restricted", purchaseRestricted: true, restrictionReason: "Manual review"}},
    blockedRestricted,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, false);
  assert.equal(blockedRestricted.statusCode, 403);
  assert.match(blockedRestricted.body.message, /restricted from making purchases/i);
  assert.match(blockedRestricted.body.message, /Manual review/);

  const blockedSuspended = makeResponse();
  requirePurchaseAllowed(
    {user: {_id: "1", accountStatus: "suspended", restrictionReason: "Abuse"}},
    blockedSuspended,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, false);
  assert.equal(blockedSuspended.statusCode, 403);
  assert.match(blockedSuspended.body.message, /suspended/i);

  const activeRes = makeResponse();
  requirePurchaseAllowed(
    {user: {_id: "1", accountStatus: "active", purchaseRestricted: false}},
    activeRes,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, true);
});

test("admin cannot suspend themselves or another admin", async () => {
  const adminId = new mongoose.Types.ObjectId();
  const otherAdminId = new mongoose.Types.ObjectId();

  const restoreSelf = stubUserFindById({
    _id: adminId,
    role: "admin",
    accountStatus: "active",
  });
  try {
    const req = {
      params: {id: String(adminId)},
      user: {_id: adminId, role: "admin"},
      body: {accountStatus: "suspended", reason: "Testing self"},
    };
    const res = makeResponse();
    await updateUserStatus(req, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /own account/i);
  } finally {
    restoreSelf();
  }

  const restoreOtherAdmin = stubUserFindById({
    _id: otherAdminId,
    role: "admin",
    accountStatus: "active",
  });
  try {
    const req = {
      params: {id: String(otherAdminId)},
      user: {_id: adminId, role: "admin"},
      body: {accountStatus: "suspended", reason: "Testing admin"},
    };
    const res = makeResponse();
    await updateUserStatus(req, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /admin accounts cannot/i);
  } finally {
    restoreOtherAdmin();
  }
});

test("admin can suspend, restrict, restore, and reactivate a customer", async () => {
  const adminId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();
  let saveCalls = 0;
  const customerDoc = {
    _id: customerId,
    name: "Asha",
    email: "asha@example.com",
    role: "user",
    accountStatus: "active",
    purchaseRestricted: false,
    restrictionReason: "",
    async save() {
      saveCalls += 1;
      return this;
    },
  };

  const restore = stubUserFindById(customerDoc);
  try {
    // Missing reason rejected
    const missingReasonRes = makeResponse();
    await updateUserStatus({
      params: {id: String(customerId)},
      user: {_id: adminId, role: "admin"},
      body: {accountStatus: "suspended", reason: "   "},
    }, missingReasonRes);
    assert.equal(missingReasonRes.statusCode, 400);

    // Restrict purchasing
    const restrictRes = makeResponse();
    await updateUserStatus({
      params: {id: String(customerId)},
      user: {_id: adminId, role: "admin"},
      body: {accountStatus: "restricted", purchaseRestricted: true, reason: "Unverified address"},
    }, restrictRes);
    assert.equal(restrictRes.statusCode, 200);
    assert.equal(customerDoc.accountStatus, "restricted");
    assert.equal(customerDoc.purchaseRestricted, true);
    assert.equal(customerDoc.restrictionReason, "Unverified address");

    // Suspend
    const suspendRes = makeResponse();
    await updateUserStatus({
      params: {id: String(customerId)},
      user: {_id: adminId, role: "admin"},
      body: {accountStatus: "suspended", reason: "Policy violation"},
    }, suspendRes);
    assert.equal(suspendRes.statusCode, 200);
    assert.equal(customerDoc.accountStatus, "suspended");
    assert.equal(customerDoc.restrictionReason, "Policy violation");

    // Reactivate / restore
    const activateRes = makeResponse();
    await updateUserStatus({
      params: {id: String(customerId)},
      user: {_id: adminId, role: "admin"},
      body: {accountStatus: "active", purchaseRestricted: false, reason: ""},
    }, activateRes);
    assert.equal(activateRes.statusCode, 200);
    assert.equal(customerDoc.accountStatus, "active");
    assert.equal(customerDoc.purchaseRestricted, false);
    assert.equal(customerDoc.restrictionReason, "");
    assert.equal(saveCalls, 3);
  } finally {
    restore();
  }
});

test("admin middleware rejects non-admin users", () => {
  const res = makeResponse();
  let nextCalled = false;
  admin({user: {role: "user"}}, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("loginUser and verifyLoginOtp reject suspended customers", async () => {
  const passwordHash = await bcrypt.hash("secret123", 4);
  const otp = "123456";
  const otpHash = crypto.createHash("sha256").update(otp).digest("hex");
  const suspendedUser = {
    _id: new mongoose.Types.ObjectId(),
    email: "blocked@example.com",
    password: passwordHash,
    accountStatus: "suspended",
    restrictionReason: "Account suspended by admin",
    loginOtpHash: otpHash,
    loginOtpExpires: new Date(Date.now() + 60_000),
    loginOtpAttempts: 0,
  };

  const originalFindOne = User.findOne;
  User.findOne = () => ({
    select: async () => suspendedUser,
  });

  try {
    const loginRes = makeResponse();
    await loginUser({body: {email: "blocked@example.com", password: "secret123"}}, loginRes);
    assert.equal(loginRes.statusCode, 403);
    assert.match(loginRes.body.message, /suspended/i);

    const otpRes = makeResponse();
    await verifyLoginOtp({body: {email: "blocked@example.com", otp}}, otpRes);
    assert.equal(otpRes.statusCode, 403);
    assert.match(otpRes.body.message, /suspended/i);
  } finally {
    User.findOne = originalFindOne;
  }
});

