const express = require("express");
const router = express.Router();
const {registerUser, verifyRegistrationOtp, resendRegistrationOtp, loginUser, getUsers, updateProfile, verifyProfileEmail, updateUserStatus} = require("../controller/authcontroller");
const {protect} = require('../middleware/authmiddleware');
const {admin} = require('../middleware/adminmiddleware');
const {
    forgotPassword,
    verifyResetOtp,
    resetPassword,
    resendResetOtp,
} = require("../controller/passwordresetcontroller");
const createRateLimiter = require("../middleware/ratelimit");

const passwordResetRequestLimit = createRateLimiter({
    limit: 5,
    windowMs: 15 * 60 * 1000,
    message: "Too many recovery requests. Please wait before trying again.",
});
const passwordResetVerifyLimit = createRateLimiter({
    limit: 10,
    windowMs: 15 * 60 * 1000,
    message: "Too many verification attempts. Please wait before trying again.",
});
const passwordResetCompletionLimit = createRateLimiter({
    limit: 10,
    windowMs: 15 * 60 * 1000,
    message: "Too many password reset attempts. Please wait before trying again.",
});

router.post("/register",registerUser);
router.post("/register/verify-otp",verifyRegistrationOtp);
router.post("/register/resend-otp",resendRegistrationOtp);
router.post("/login",loginUser);
router.post("/forgot-password",passwordResetRequestLimit,forgotPassword);
router.post("/verify-reset-otp",passwordResetVerifyLimit,verifyResetOtp);
router.post("/reset-password",passwordResetCompletionLimit,resetPassword);
router.post("/resend-reset-otp",passwordResetRequestLimit,resendResetOtp);
router.put("/profile",protect,updateProfile);
router.post("/profile/email/verify",protect,verifyProfileEmail);
router.get("/users",protect , admin, getUsers);
router.put("/users/:id/status", protect, admin, updateUserStatus);

module.exports = router;