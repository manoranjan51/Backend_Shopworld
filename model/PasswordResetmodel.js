const mongoose = require("mongoose");

const passwordResetSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
  },
  accountType: {
    type: String,
    enum: ["customer", "admin"],
    required: true,
  },
  otpHash: {
    type: String,
    required: true,
  },
  expiresAt: {
    type: Date,
    required: true,
    expires: 0,
  },
  sentAt: {
    type: Date,
    required: true,
  },
  attempts: {
    type: Number,
    default: 0,
  },
  resetTokenHash: String,
  resetTokenExpiresAt: Date,
});

passwordResetSchema.index({userId: 1, accountType: 1}, {unique: true});

module.exports = mongoose.model("PasswordReset", passwordResetSchema);
