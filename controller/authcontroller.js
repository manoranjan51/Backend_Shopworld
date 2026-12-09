const User = require("../model/Usermodel");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const sendmail = require("../utils/sendmail");

const ACCOUNT_STATUSES = ["active", "suspended", "restricted"];
const MAX_RESTRICTION_REASON_LENGTH = 300;
const REGISTRATION_OTP_LIFETIME_MS = 5 * 60 * 1000;
const REGISTRATION_OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_REGISTRATION_OTP_ATTEMPTS = 5;

const formatSuspendedMessage = (reason) =>
  reason
    ? `Your account has been suspended. Contact support for assistance. Reason: ${reason}`
    : "Your account has been suspended. Contact support for assistance.";

const userStatusFields = (user) => ({
  accountStatus: user.accountStatus || "active",
  purchaseRestricted: Boolean(user.purchaseRestricted),
  restrictionReason: user.restrictionReason || "",
});

// TODOS : Implement JWT token generation for authentication
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "30d" });
};

const clearRegistrationOtp = (user) => {
  user.registrationOtpHash = undefined;
  user.registrationOtpExpires = undefined;
  user.registrationOtpSentAt = undefined;
  user.registrationOtpAttempts = 0;
};

const registerUser = async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  const password = req.body?.password;

  if (!name || name.length > 80) {
    return res.status(400).json({ message: "Enter a name up to 80 characters." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }
  if (typeof password !== "string" || password.length < 6 || password.length > 128) {
    return res
      .status(400)
      .json({ message: "Your password must be between 6 and 128 characters." });
  }

  try {
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User already exists" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const otp = crypto.randomInt(100000, 1000000).toString();
    const sentAt = new Date();
    const user = await User.create({
      name,
      email,
      password: hashedPassword,
      role: "user",
      verified: false,
      registrationOtpHash: crypto.createHash("sha256").update(otp).digest("hex"),
      registrationOtpExpires: new Date(sentAt.getTime() + REGISTRATION_OTP_LIFETIME_MS),
      registrationOtpSentAt: sentAt,
      registrationOtpAttempts: 0,
    });

    try {
      await sendmail(
        email,
        "Verify your ShopWorld account",
        `Your ShopWorld registration code is ${otp}. It expires in 5 minutes. If you did not create an account, you can ignore this email.`,
      );
    } catch (error) {
      console.error("Registration OTP email delivery failed", error);
      try {
        await User.deleteOne({ _id: user._id, verified: false });
      } catch (cleanupError) {
        console.error("Unverified registration cleanup failed", cleanupError);
      }
      return res.status(503).json({
        message: "Email delivery failed. Please try registering again later.",
      });
    }

    return res.status(201).json({
      otpRequired: true,
      email: user.email,
      message: "A verification code has been sent to your email address.",
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: "User already exists" });
    }
    console.error("Registration request failed", error);
    return res.status(500).json({ message: "Server error" });
  }
};

const verifyRegistrationOtp = async (req, res) => {
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  const otp = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }
  if (!/^\d{6}$/.test(otp)) {
    return res.status(400).json({ message: "Enter the 6-digit code from your email." });
  }

  try {
    const user = await User.findOne({ email, role: "user", verified: false }).select(
      "+registrationOtpHash +registrationOtpExpires +registrationOtpSentAt +registrationOtpAttempts",
    );
    if (!user) {
      return res.status(400).json({ message: "No pending registration matches that email." });
    }

    if (
      !user.registrationOtpHash ||
      !user.registrationOtpExpires ||
      user.registrationOtpExpires.getTime() <= Date.now() ||
      user.registrationOtpAttempts >= MAX_REGISTRATION_OTP_ATTEMPTS
    ) {
      if (user.registrationOtpHash) {
        clearRegistrationOtp(user);
        await user.save();
      }
      return res.status(400).json({
        message: "That code is invalid or expired. Request a new code and try again.",
      });
    }

    const submittedHash = crypto.createHash("sha256").update(otp).digest();
    const savedHash = Buffer.from(user.registrationOtpHash, "hex");
    if (
      savedHash.length !== submittedHash.length ||
      !crypto.timingSafeEqual(savedHash, submittedHash)
    ) {
      user.registrationOtpAttempts += 1;
      if (user.registrationOtpAttempts >= MAX_REGISTRATION_OTP_ATTEMPTS) {
        clearRegistrationOtp(user);
      }
      await user.save();
      return res.status(400).json({
        message: user.registrationOtpHash
          ? "That code is incorrect. Check your email and try again."
          : "Too many incorrect attempts. Request a new code to continue.",
      });
    }

    user.verified = true;
    clearRegistrationOtp(user);
    await user.save();

    return res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      verified: user.verified,
      ...userStatusFields(user),
      token: generateToken(user._id),
    });
  } catch (error) {
    console.error("Registration code verification failed", error);
    return res.status(500).json({ message: "Unable to verify your email address." });
  }
};

const resendRegistrationOtp = async (req, res) => {
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }

  try {
    const user = await User.findOne({ email, role: "user", verified: false }).select(
      "+registrationOtpSentAt",
    );
    if (!user) {
      return res.status(400).json({ message: "No pending registration matches that email." });
    }

    if (
      user.registrationOtpSentAt &&
      Date.now() - user.registrationOtpSentAt.getTime() <
        REGISTRATION_OTP_RESEND_COOLDOWN_MS
    ) {
      return res.status(429).json({
        message: "Please wait 30 seconds before requesting another verification code.",
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const sentAt = new Date();
    user.registrationOtpHash = crypto.createHash("sha256").update(otp).digest("hex");
    user.registrationOtpExpires = new Date(sentAt.getTime() + REGISTRATION_OTP_LIFETIME_MS);
    user.registrationOtpSentAt = sentAt;
    user.registrationOtpAttempts = 0;
    await user.save();

    try {
      await sendmail(
        email,
        "Your ShopWorld verification code",
        `Your new ShopWorld registration code is ${otp}. It expires in 5 minutes. If you did not create an account, you can ignore this email.`,
      );
    } catch (error) {
      console.error("Registration OTP resend email delivery failed", error);
      clearRegistrationOtp(user);
      await user.save();
      return res.status(503).json({
        message: "Email delivery failed. Please try again.",
      });
    }

    return res.json({
      message: "A new verification code has been sent to your email address.",
    });
  } catch (error) {
    console.error("Registration code resend failed", error);
    return res.status(500).json({ message: "Unable to resend the verification code." });
  }
};

const loginUser = async (req, res) => {
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  const password = req.body?.password;
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    typeof password !== "string" ||
    !password
  ) {
    return res.status(400).json({ message: "Invalid email or password" });
  }

  try {
    const user = await User.findOne({ email });
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    if (user.accountStatus === "suspended") {
      return res.status(403).json({
        message: formatSuspendedMessage(user.restrictionReason),
        ...userStatusFields(user),
      });
    }

    if (user.verified !== true) {
      return res.status(403).json({
        message: "Please verify your email address before signing in.",
      });
    }

    return res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      ...userStatusFields(user),
      token: generateToken(user._id),
    });
  } catch (error) {
    console.error("Login request failed", error);
    return res.status(500).json({ message: "Unable to start sign-in" });
  }
};

// Get user

const getUsers = async (req, res) => {
  try {
    const users = await User.find({}).select("-password");
    res.status(200).json(users);
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const updateProfile = async (req, res) => {
  try {
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    const email =
      typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";

    if (!name || name.length > 80) {
      return res
        .status(400)
        .json({ message: "Enter a name up to 80 characters." });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ message: "Enter a valid email address." });
    }

    const existingUser = await User.findOne({
      _id: { $ne: req.user._id },
      email,
    });
    if (existingUser) {
      return res
        .status(409)
        .json({ message: "That email address is already in use." });
    }

    const user = await User.findById(req.user._id).select(
      "+pendingEmail +profileOtpHash +profileOtpExpires +profileOtpSentAt +profileOtpAttempts",
    );
    user.name = name;
    if (email !== user.email) {
      if (
        user.profileOtpSentAt &&
        Date.now() - user.profileOtpSentAt.getTime() < 30 * 1000
      ) {
        return res
          .status(429)
          .json({
            message:
              "An email-change code was just sent. Check the new email address before requesting another.",
          });
      }

      const otp = crypto.randomInt(100000, 1000000).toString();
      user.pendingEmail = email;
      user.profileOtpHash = crypto
        .createHash("sha256")
        .update(otp)
        .digest("hex");
      user.profileOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
      user.profileOtpSentAt = new Date();
      user.profileOtpAttempts = 0;
      await user.save();

      try {
        await sendmail(
          email,
          "Verify your new ShopWorld email",
          `Your ShopWorld email verification code is ${otp}. It expires in 10 minutes. If you did not request this change, ignore this email.`,
        );
      } catch (error) {
        console.error("Profile email OTP delivery failed:", error.message);
        user.pendingEmail = undefined;
        user.profileOtpHash = undefined;
        user.profileOtpExpires = undefined;
        user.profileOtpSentAt = undefined;
        user.profileOtpAttempts = 0;
        await user.save();
        return res
          .status(503)
          .json({
            message:
              "We couldn't send the verification code. Check the email address and try again.",
          });
      }

      return res.json({
        otpRequired: true,
        pendingEmail: email,
        name: user.name,
        message: "A verification code was sent to your new email address.",
      });
    }

    await user.save();

    return res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      verified: user.verified,
      ...userStatusFields(user),
      token: req.headers.authorization.split(" ")[1],
    });
  } catch (error) {
    if (error.code === 11000) {
      return res
        .status(409)
        .json({ message: "That email address is already in use." });
    }
    console.error("Profile update failed", error);
    return res
      .status(500)
      .json({ message: "We couldn't update your profile." });
  }
};

const verifyProfileEmail = async (req, res) => {
  try {
    const otp = typeof req.body.otp === "string" ? req.body.otp.trim() : "";
    if (!/^\d{6}$/.test(otp)) {
      return res
        .status(400)
        .json({
          message: "Enter the 6-digit verification code from your new email.",
        });
    }

    const user = await User.findById(req.user._id).select(
      "+pendingEmail +profileOtpHash +profileOtpExpires +profileOtpSentAt +profileOtpAttempts",
    );
    if (
      !user?.pendingEmail ||
      !user.profileOtpHash ||
      !user.profileOtpExpires ||
      user.profileOtpExpires.getTime() <= Date.now() ||
      user.profileOtpAttempts >= 5
    ) {
      if (user) {
        user.pendingEmail = undefined;
        user.profileOtpHash = undefined;
        user.profileOtpExpires = undefined;
        user.profileOtpSentAt = undefined;
        user.profileOtpAttempts = 0;
        await user.save();
      }
      return res
        .status(400)
        .json({
          message:
            "That verification code is invalid or expired. Save the new email again.",
        });
    }

    const existingUser = await User.findOne({
      _id: { $ne: user._id },
      email: user.pendingEmail,
    });
    if (existingUser) {
      return res
        .status(409)
        .json({ message: "That email address is already in use." });
    }

    const submittedHash = crypto.createHash("sha256").update(otp).digest();
    const savedHash = Buffer.from(user.profileOtpHash, "hex");
    if (
      savedHash.length !== submittedHash.length ||
      !crypto.timingSafeEqual(savedHash, submittedHash)
    ) {
      user.profileOtpAttempts += 1;
      if (user.profileOtpAttempts >= 5) {
        user.pendingEmail = undefined;
        user.profileOtpHash = undefined;
        user.profileOtpExpires = undefined;
        user.profileOtpSentAt = undefined;
        user.profileOtpAttempts = 0;
      }
      await user.save();
      return res.status(400).json({
        message: user.profileOtpHash
          ? "That code is incorrect. Check the new email and try again."
          : "Too many incorrect attempts. Save the new email again.",
      });
    }

    user.email = user.pendingEmail;
    user.verified = true;
    user.pendingEmail = undefined;
    user.profileOtpHash = undefined;
    user.profileOtpExpires = undefined;
    user.profileOtpSentAt = undefined;
    user.profileOtpAttempts = 0;
    await user.save();

    return res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      verified: user.verified,
      ...userStatusFields(user),
      token: req.headers.authorization.split(" ")[1],
    });
  } catch (error) {
    if (error.code === 11000) {
      return res
        .status(409)
        .json({ message: "That email address is already in use." });
    }
    console.error("Profile email verification failed", error);
    return res
      .status(500)
      .json({ message: "We couldn't verify your email address." });
  }
};

const updateUserStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid customer ID." });
    }

    const body = req.body || {};
    const requestedStatus =
      typeof body.accountStatus === "string"
        ? body.accountStatus.trim().toLowerCase()
        : "";
    if (!ACCOUNT_STATUSES.includes(requestedStatus)) {
      return res
        .status(400)
        .json({
          message: "Account status must be active, suspended, or restricted.",
        });
    }

    if (body.reason !== undefined && typeof body.reason !== "string") {
      return res
        .status(400)
        .json({ message: "Restriction reason must be text." });
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length > MAX_RESTRICTION_REASON_LENGTH) {
      return res
        .status(400)
        .json({
          message: `Reason must be ${MAX_RESTRICTION_REASON_LENGTH} characters or fewer.`,
        });
    }

    const targetUser = await User.findById(id).select("-password");
    if (!targetUser) {
      return res.status(404).json({ message: "Customer account not found." });
    }

    if (String(targetUser._id) === String(req.user._id)) {
      return res
        .status(400)
        .json({ message: "You cannot change your own account status." });
    }
    if (targetUser.role === "admin") {
      return res
        .status(403)
        .json({ message: "Admin accounts cannot be suspended or restricted." });
    }

    const nextPurchaseRestricted =
      requestedStatus === "active"
        ? false
        : requestedStatus === "restricted"
          ? true
          : typeof body.purchaseRestricted === "boolean"
            ? body.purchaseRestricted
            : Boolean(targetUser.purchaseRestricted);

    if (
      (requestedStatus === "suspended" || nextPurchaseRestricted) &&
      !reason
    ) {
      return res
        .status(400)
        .json({
          message:
            "Provide a reason for suspending or restricting this account.",
        });
    }

    targetUser.accountStatus = requestedStatus;
    targetUser.purchaseRestricted = nextPurchaseRestricted;
    targetUser.restrictionReason = requestedStatus === "active" ? "" : reason;
    targetUser.statusUpdatedAt = new Date();
    targetUser.statusUpdatedBy = req.user._id;
    await targetUser.save();

    return res.status(200).json(targetUser);
  } catch (error) {
    console.error("Account status update failed", error);
    return res
      .status(500)
      .json({ message: "We couldn't update that account status." });
  }
};

module.exports = {
  registerUser,
  verifyRegistrationOtp,
  resendRegistrationOtp,
  loginUser,
  getUsers,
  updateProfile,
  verifyProfileEmail,
  updateUserStatus,
};
