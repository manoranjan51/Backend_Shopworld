const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../model/Usermodel");
const PasswordReset = require("../model/PasswordResetmodel");
const sendmail = require("../utils/sendmail");

const OTP_LIFETIME_MS = 5 * 60 * 1000;
const RESET_TOKEN_LIFETIME_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const GENERIC_RESPONSE = {
  message: "If an account matches that email, a verification code has been sent.",
  expiresIn: OTP_LIFETIME_MS / 1000,
  resendAfter: RESEND_COOLDOWN_MS / 1000,
};

const roleForAccountType = (accountType) => (
  accountType === "customer" ? "user" : accountType === "admin" ? "admin" : null
);

const normalizeRequest = (body) => {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const accountType = body.accountType;
  if (!roleForAccountType(accountType) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254) {
    return null;
  }
  return {email, accountType, role: roleForAccountType(accountType)};
};

const hashOtp = (otp, accountType, email, secret) => crypto
  .createHmac("sha256", secret)
  .update(`${accountType}:${email}:${otp}`)
  .digest("hex");

const hashResetToken = (token, accountType, secret) => crypto
  .createHmac("sha256", secret)
  .update(`${accountType}:${token}`)
  .digest("hex");

const equalHashes = (left, right) => {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return leftBuffer.length === rightBuffer.length &&
    leftBuffer.length > 0 &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

const cookieNameForAccountType = (accountType) => (
  accountType === "admin" ? "shopworld_admin_reset" : "shopworld_customer_reset"
);

const readCookies = (header = "") => header.split(";").reduce((cookies, part) => {
  const separator = part.indexOf("=");
  if (separator > 0) {
    const name = part.slice(0, separator).trim();
    cookies[name] = part.slice(separator + 1).trim();
  }
  return cookies;
}, {});

const createPasswordResetHandlers = ({
  UserModel = User,
  PasswordResetModel = PasswordReset,
  sendMail = sendmail,
  hashPassword = (password) => bcrypt.hash(password, 10),
  now = () => Date.now(),
  randomInt = crypto.randomInt,
  randomBytes = crypto.randomBytes,
  secret = () => process.env.JWT_SECRET,
  logger = console,
} = {}) => {
  const genericResponse = (res) => res.status(202).json(GENERIC_RESPONSE);
  const deliveryFailure = (error) => {
    logger.error("Password recovery email delivery failed", error?.message || "Unknown email error");
  };

  const sendCode = async (req, res) => {
    const request = normalizeRequest(req.body || {});
    if (!request) {
      return res.status(400).json({message: "Enter a valid email address and account type."});
    }

    try {
      const {email, accountType, role} = request;
      const user = await UserModel.findOne({email, role});
      if (!user) return genericResponse(res);

      const currentTime = now();
      const existing = await PasswordResetModel.findOne({userId: user._id, accountType});
      if (existing?.sentAt && currentTime - existing.sentAt.getTime() < RESEND_COOLDOWN_MS) {
        return genericResponse(res);
      }

      const otp = randomInt(100000, 1000000).toString();
      const otpHash = hashOtp(otp, accountType, email, secret());
      const expiresAt = new Date(currentTime + OTP_LIFETIME_MS);
      const record = await PasswordResetModel.findOneAndUpdate(
        {userId: user._id, accountType},
        {
          $set: {email, otpHash, expiresAt, sentAt: new Date(currentTime), attempts: 0},
          $unset: {resetTokenHash: "", resetTokenExpiresAt: ""},
        },
        {new: true, upsert: true, setDefaultsOnInsert: true},
      );

      const subject = "Your ShopWorld password reset code";
      const text = `Your ShopWorld password reset code is ${otp}. It expires in 5 minutes. If you did not request a password reset, you can ignore this email.`;
      const html = `<div style="margin:0;padding:36px 16px;background:#fbfaf7;font-family:Arial,sans-serif;color:#1c2924"><div style="max-width:520px;margin:0 auto;padding:32px;background:#fff;border:1px solid #e9e9e3"><p style="margin:0 0 8px;color:#245c45;font-size:12px;font-weight:bold;letter-spacing:2px">SHOPWORLD</p><h1 style="margin:0 0 16px;font-size:24px">Reset your password</h1><p style="color:#59645d;line-height:1.6">Use this one-time code to continue. It expires in 5 minutes.</p><div style="margin:24px 0;padding:18px;background:#edf0e7;color:#183e30;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px">${otp}</div><p style="color:#78817b;font-size:13px;line-height:1.6">If you did not request this change, you can safely ignore this email. Your password will not change.</p></div></div>`;

      const response = genericResponse(res);
      Promise.resolve()
        .then(() => sendMail(email, subject, text, html))
        .catch(async (error) => {
          deliveryFailure(error);
          try {
            await PasswordResetModel.deleteOne({_id: record._id, otpHash});
          } catch (cleanupError) {
            logger.error("Password recovery record cleanup failed", cleanupError?.message || "Unknown error");
          }
        });
      return response;
    } catch (error) {
      logger.error("Password recovery request failed", error?.message || "Unknown error");
      return res.status(500).json({message: "We couldn't process the recovery request. Please try again."});
    }
  };

  const verifyResetOtp = async (req, res) => {
    const request = normalizeRequest(req.body || {});
    const otp = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";
    if (!request || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({message: "Enter a valid email address and 6-digit code."});
    }

    try {
      const {email, accountType, role} = request;
      const record = await PasswordResetModel.findOne({email, accountType});
      const currentTime = now();
      if (!record || !record.otpHash || !record.expiresAt ||
          record.expiresAt.getTime() <= currentTime || record.attempts >= MAX_OTP_ATTEMPTS) {
        if (record && (!record.expiresAt || record.expiresAt.getTime() <= currentTime ||
            record.attempts >= MAX_OTP_ATTEMPTS)) {
          await PasswordResetModel.deleteOne({_id: record._id, otpHash: record.otpHash});
        }
        return res.status(400).json({message: "That code is invalid or expired. Request a new code and try again."});
      }

      const user = await UserModel.findOne({_id: record.userId, email, role});
      if (!user) {
        await PasswordResetModel.deleteOne({_id: record._id});
        return res.status(400).json({message: "That code is invalid or expired. Request a new code and try again."});
      }

      const submittedHash = hashOtp(otp, accountType, email, secret());
      if (!equalHashes(record.otpHash, submittedHash)) {
        const attemptedRecord = await PasswordResetModel.findOneAndUpdate(
          {
            _id: record._id,
            otpHash: record.otpHash,
            expiresAt: {$gt: new Date(currentTime)},
            attempts: {$lt: MAX_OTP_ATTEMPTS},
          },
          {$inc: {attempts: 1}},
          {new: true},
        );
        if (!attemptedRecord) {
          return res.status(400).json({message: "That code is invalid or expired. Request a new code and try again."});
        }
        if (attemptedRecord.attempts >= MAX_OTP_ATTEMPTS) {
          await PasswordResetModel.deleteOne({_id: record._id, otpHash: record.otpHash});
          return res.status(400).json({message: "Too many incorrect attempts. Request a new code to continue."});
        }
        return res.status(400).json({message: "That code is incorrect. Check your email and try again."});
      }

      const resetToken = randomBytes(32).toString("hex");
      const resetTokenExpiresAt = new Date(currentTime + RESET_TOKEN_LIFETIME_MS);
      const verified = await PasswordResetModel.findOneAndUpdate(
        {
          _id: record._id,
          otpHash: record.otpHash,
          expiresAt: {$gt: new Date(currentTime)},
          attempts: {$lt: MAX_OTP_ATTEMPTS},
        },
        {
          $set: {
            expiresAt: resetTokenExpiresAt,
            resetTokenHash: hashResetToken(resetToken, accountType, secret()),
            resetTokenExpiresAt,
            attempts: 0,
          },
          $unset: {otpHash: ""},
        },
        {new: true},
      );
      if (!verified) {
        return res.status(400).json({message: "That code is invalid or expired. Request a new code and try again."});
      }

      res.cookie(cookieNameForAccountType(accountType), resetToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: process.env.NODE_ENV === "production" ? "none" : "strict",
        path: "/api/auth/reset-password",
        maxAge: RESET_TOKEN_LIFETIME_MS,
      });
      return res.json({message: "Code verified. You can now choose a new password."});
    } catch (error) {
      logger.error("Password recovery code verification failed", error?.message || "Unknown error");
      return res.status(500).json({message: "We couldn't verify the code. Please try again."});
    }
  };

  const resetPassword = async (req, res) => {
    const accountType = req.body?.accountType;
    const role = roleForAccountType(accountType);
    const password = req.body?.password;
    if (!role) {
      return res.status(400).json({message: "Choose a valid account type."});
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
      return res.status(400).json({message: "Your password must be between 8 and 128 characters."});
    }

    const token = readCookies(req.headers?.cookie)[cookieNameForAccountType(accountType)];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
      return res.status(401).json({message: "Your password reset session is invalid or expired. Request a new code."});
    }

    try {
      const tokenHash = hashResetToken(token, accountType, secret());
      const resetRecord = await PasswordResetModel.findOneAndDelete({
        accountType,
        resetTokenHash: tokenHash,
        resetTokenExpiresAt: {$gt: new Date(now())},
      });
      if (!resetRecord) {
        return res.status(401).json({message: "Your password reset session is invalid or expired. Request a new code."});
      }

      const hashedPassword = await hashPassword(password);
      const user = await UserModel.findOneAndUpdate(
        {_id: resetRecord.userId, role},
        {$set: {password: hashedPassword}},
        {new: true},
      );
      if (!user) {
        return res.status(401).json({message: "Your password reset session is invalid or expired. Request a new code."});
      }

      await PasswordResetModel.deleteMany({userId: resetRecord.userId});
      res.clearCookie(cookieNameForAccountType(accountType), {path: "/api/auth/reset-password"});
      return res.json({message: "Your password has been updated. Sign in with your new password."});
    } catch (error) {
      logger.error("Password reset failed", error?.message || "Unknown error");
      return res.status(500).json({message: "We couldn't update your password. Please try again."});
    }
  };

  return {
    forgotPassword: sendCode,
    resendResetOtp: sendCode,
    verifyResetOtp,
    resetPassword,
  };
};

const handlers = createPasswordResetHandlers();

module.exports = {
  ...handlers,
  createPasswordResetHandlers,
  roleForAccountType,
  normalizeRequest,
};
