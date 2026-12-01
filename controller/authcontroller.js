const User = require("../model/Usermodel");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const sendmail= require("../utils/sendmail")

const ACCOUNT_STATUSES = ["active", "suspended", "restricted"];
const MAX_RESTRICTION_REASON_LENGTH = 300;

const formatSuspendedMessage = (reason) => (
    reason
        ? `Your account has been suspended. Contact support for assistance. Reason: ${reason}`
        : "Your account has been suspended. Contact support for assistance."
);

const userStatusFields = (user) => ({
    accountStatus: user.accountStatus || "active",
    purchaseRestricted: Boolean(user.purchaseRestricted),
    restrictionReason: user.restrictionReason || "",
});


    // TODOS : Implement JWT token generation for authentication
const generateToken = (id) =>{
    return jwt.sign({id},process.env.JWT_SECRET,{expiresIn:'30d'});
};

// Register a new user
const registerUser = async (req, res) => {
  const { name, email, password } = req.body;

  try {
    // Check existing user
    const existingUser = await User.findOne({ email });

    if (existingUser) {
      return res.status(400).json({
        message: "User already exists",
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Create user
    const user = await User.create({
      name,
      email,
      password: hashedPassword,
    });

    return res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      verified: user.verified,
      ...userStatusFields(user),
      token: generateToken(user._id),
    });

  } catch (error) {
    console.log(error);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// Login User 

const loginUser = async (req , res) =>{
    const {email , password} = req.body;
    if (typeof email !== "string" || typeof password !== "string" || !password) {
        return res.status(400).json({message:'Invalid email or password'});
    }

    try {
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        const user = await User.findOne({email: normalizedEmail}).select("+loginOtpSentAt");
        if(user && (await bcrypt.compare(password, user.password))){
            if (user.accountStatus === "suspended") {
                return res.status(403).json({
                    message: formatSuspendedMessage(user.restrictionReason),
                    ...userStatusFields(user),
                });
            }

            if (user.loginOtpSentAt && Date.now() - user.loginOtpSentAt.getTime() < 30 * 1000) {
                return res.status(429).json({message:"A sign-in code was just sent. Check your email before requesting another."});
            }

            const otp = crypto.randomInt(100000, 1000000).toString();
            user.loginOtpHash = crypto.createHash("sha256").update(otp).digest("hex");
            user.loginOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
            user.loginOtpSentAt = new Date();
            user.loginOtpAttempts = 0;
            await user.save();

            try {
                await sendmail(
                    user.email,
                    "Your ShopWorld sign-in code",
                    `Your ShopWorld sign-in code is ${otp}. It expires in 10 minutes. If you did not try to sign in, you can ignore this email.`
                );
            } catch {
                console.error("Login code email delivery failed");
                user.loginOtpHash = undefined;
                user.loginOtpExpires = undefined;
                user.loginOtpSentAt = undefined;
                user.loginOtpAttempts = 0;
                await user.save();
                return res.status(503).json({message:"We couldn't send your sign-in code. Check the server email configuration and try again."});
            }

            return res.json({
                otpRequired: true,
                email: user.email,
                message: "A sign-in code has been sent to your email address.",
            });
        }else{
            return res.status(400).json({message:'Invalid email or password'});
        }

    } catch (error) {
        console.error("Login request failed", error);
        return res.status(500).json({message:'Unable to start sign-in'});
    }
};

const verifyLoginOtp = async (req, res) => {
    const normalizedEmail = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const otp = typeof req.body.otp === "string" ? req.body.otp.trim() : "";

    if (!/^\d{6}$/.test(otp)) {
        return res.status(400).json({message:"Enter the 6-digit code from your email."});
    }

    try {
        const user = await User.findOne({email: normalizedEmail})
            .select("+loginOtpHash +loginOtpExpires +loginOtpSentAt +loginOtpAttempts");

        if (user && user.accountStatus === "suspended") {
            return res.status(403).json({
                message: formatSuspendedMessage(user.restrictionReason),
                ...userStatusFields(user),
            });
        }

        if (!user || !user.loginOtpHash || !user.loginOtpExpires ||
            user.loginOtpExpires.getTime() <= Date.now() ||
            user.loginOtpAttempts >= 5) {
            if (user && user.loginOtpHash) {
                user.loginOtpHash = undefined;
                user.loginOtpExpires = undefined;
                user.loginOtpSentAt = undefined;
                user.loginOtpAttempts = 0;
                await user.save();
            }
            return res.status(400).json({message:"That code is invalid or expired. Sign in again to request a new code."});
        }

        const submittedHash = crypto.createHash("sha256").update(otp).digest();
        const savedHash = Buffer.from(user.loginOtpHash, "hex");
        if (savedHash.length !== submittedHash.length || !crypto.timingSafeEqual(savedHash, submittedHash)) {
            user.loginOtpAttempts += 1;
            if (user.loginOtpAttempts >= 5) {
                user.loginOtpHash = undefined;
                user.loginOtpExpires = undefined;
                user.loginOtpSentAt = undefined;
                user.loginOtpAttempts = 0;
            }
            await user.save();
            return res.status(400).json({
                message: user.loginOtpHash
                    ? "That code is incorrect. Check your email and try again."
                    : "Too many incorrect attempts. Sign in again to request a new code.",
            });
        }

        user.loginOtpHash = undefined;
        user.loginOtpExpires = undefined;
        user.loginOtpSentAt = undefined;
        user.loginOtpAttempts = 0;
        await user.save();

        return res.json({
            _id:user._id,
            name:user.name,
            email:user.email,
            role:user.role,
            ...userStatusFields(user),
            token:generateToken(user._id),
        });
    } catch (error) {
        console.error("Login code verification failed", error);
        return res.status(500).json({message:"Unable to verify the sign-in code"});
    }
};

// Get user

const getUsers = async(req , res)=>{
    try {
        const users = await User.find({}).select('-password');
        res.status(200).json(users);
    } catch (error) {
        res.status(500).json({message:'Server error'})
    };

};

const updateProfile = async (req, res) => {
  try {
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";

    if (!name || name.length > 80) {
      return res.status(400).json({message:"Enter a name up to 80 characters."});
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({message:"Enter a valid email address."});
    }

    const existingUser = await User.findOne({_id:{$ne:req.user._id}, email});
    if (existingUser) {
      return res.status(409).json({message:"That email address is already in use."});
    }

    const user = await User.findById(req.user._id).select(
      "+pendingEmail +profileOtpHash +profileOtpExpires +profileOtpSentAt +profileOtpAttempts",
    );
    user.name = name;
    if (email !== user.email) {
      if (user.profileOtpSentAt && Date.now() - user.profileOtpSentAt.getTime() < 30 * 1000) {
        return res.status(429).json({message:"An email-change code was just sent. Check the new email address before requesting another."});
      }

      const otp = crypto.randomInt(100000, 1000000).toString();
      user.pendingEmail = email;
      user.profileOtpHash = crypto.createHash("sha256").update(otp).digest("hex");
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
        return res.status(503).json({message:"We couldn't send the verification code. Check the email address and try again."});
      }

      return res.json({
        otpRequired:true,
        pendingEmail:email,
        name:user.name,
        message:"A verification code was sent to your new email address.",
      });
    }

    await user.save();

    return res.json({
      _id:user._id,
      name:user.name,
      email:user.email,
      role:user.role,
      verified:user.verified,
      ...userStatusFields(user),
      token:req.headers.authorization.split(" ")[1],
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({message:"That email address is already in use."});
    }
    console.error("Profile update failed", error);
    return res.status(500).json({message:"We couldn't update your profile."});
  }
};

const verifyProfileEmail = async (req, res) => {
  try {
    const otp = typeof req.body.otp === "string" ? req.body.otp.trim() : "";
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({message:"Enter the 6-digit verification code from your new email."});
    }

    const user = await User.findById(req.user._id).select(
      "+pendingEmail +profileOtpHash +profileOtpExpires +profileOtpSentAt +profileOtpAttempts",
    );
    if (!user?.pendingEmail || !user.profileOtpHash || !user.profileOtpExpires ||
      user.profileOtpExpires.getTime() <= Date.now() || user.profileOtpAttempts >= 5) {
      if (user) {
        user.pendingEmail = undefined;
        user.profileOtpHash = undefined;
        user.profileOtpExpires = undefined;
        user.profileOtpSentAt = undefined;
        user.profileOtpAttempts = 0;
        await user.save();
      }
      return res.status(400).json({message:"That verification code is invalid or expired. Save the new email again."});
    }

    const existingUser = await User.findOne({_id:{$ne:user._id}, email:user.pendingEmail});
    if (existingUser) {
      return res.status(409).json({message:"That email address is already in use."});
    }

    const submittedHash = crypto.createHash("sha256").update(otp).digest();
    const savedHash = Buffer.from(user.profileOtpHash, "hex");
    if (savedHash.length !== submittedHash.length || !crypto.timingSafeEqual(savedHash, submittedHash)) {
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
        message:user.profileOtpHash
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
      _id:user._id,
      name:user.name,
      email:user.email,
      role:user.role,
      verified:user.verified,
      ...userStatusFields(user),
      token:req.headers.authorization.split(" ")[1],
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({message:"That email address is already in use."});
    }
    console.error("Profile email verification failed", error);
    return res.status(500).json({message:"We couldn't verify your email address."});
  }
};

const updateUserStatus = async (req, res) => {
  try {
    const {id} = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({message: "Invalid customer ID."});
    }

    const body = req.body || {};
    const requestedStatus = typeof body.accountStatus === "string" ? body.accountStatus.trim().toLowerCase() : "";
    if (!ACCOUNT_STATUSES.includes(requestedStatus)) {
      return res.status(400).json({message: "Account status must be active, suspended, or restricted."});
    }

    if (body.reason !== undefined && typeof body.reason !== "string") {
      return res.status(400).json({message: "Restriction reason must be text."});
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length > MAX_RESTRICTION_REASON_LENGTH) {
      return res.status(400).json({message: `Reason must be ${MAX_RESTRICTION_REASON_LENGTH} characters or fewer.`});
    }

    const targetUser = await User.findById(id).select("-password");
    if (!targetUser) {
      return res.status(404).json({message: "Customer account not found."});
    }

    if (String(targetUser._id) === String(req.user._id)) {
      return res.status(400).json({message: "You cannot change your own account status."});
    }
    if (targetUser.role === "admin") {
      return res.status(403).json({message: "Admin accounts cannot be suspended or restricted."});
    }

    const nextPurchaseRestricted = requestedStatus === "active"
      ? false
      : requestedStatus === "restricted"
        ? true
        : typeof body.purchaseRestricted === "boolean"
          ? body.purchaseRestricted
          : Boolean(targetUser.purchaseRestricted);

    if ((requestedStatus === "suspended" || nextPurchaseRestricted) && !reason) {
      return res.status(400).json({message: "Provide a reason for suspending or restricting this account."});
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
    return res.status(500).json({message: "We couldn't update that account status."});
  }
};

module.exports = {
    registerUser,
    loginUser,
    verifyLoginOtp,
    getUsers,
    updateProfile,
    verifyProfileEmail,
    updateUserStatus
};