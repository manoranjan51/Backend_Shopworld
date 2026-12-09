const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      enum: ["admin", "user"],
      default: "user",
    },

    accountStatus: {
      type: String,
      enum: ["active", "suspended", "restricted"],
      default: "active",
    },

    purchaseRestricted: {
      type: Boolean,
      default: false,
    },

    restrictionReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },

    statusUpdatedAt: {
      type: Date,
    },

    statusUpdatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    verified:{
        type:Boolean,
        default:false
    },
    registrationOtpHash: {
      type: String,
      select: false,
    },
    registrationOtpExpires: {
      type: Date,
      select: false,
    },
    registrationOtpSentAt: {
      type: Date,
      select: false,
    },
    registrationOtpAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    pendingEmail: {
      type: String,
      lowercase: true,
      trim: true,
      select: false,
    },
    profileOtpHash: {
      type: String,
      select: false,
    },
    profileOtpExpires: {
      type: Date,
      select: false,
    },
    profileOtpSentAt: {
      type: Date,
      select: false,
    },
    profileOtpAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);
module.exports = mongoose.model("User", userSchema);