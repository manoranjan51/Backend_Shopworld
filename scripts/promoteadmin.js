require("dotenv").config();

const mongoose = require("mongoose");
const User = require("../model/Usermodel");

const promoteAdmin = async () => {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    throw new Error("Usage: npm run admin:promote -- <registered-email>");
  }
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required. Configure backend/.env first.");
  }

  await mongoose.connect(process.env.MONGO_URI);
  const user = await User.findOne({email});
  if (!user) {
    throw new Error("No registered account matches that email.");
  }
  if (user.role === "admin") {
    console.log("The account already has admin access.");
    return;
  }

  user.role = "admin";
  await user.save();
  console.log("Admin access granted to the registered account.");
};

promoteAdmin()
  .catch((error) => {
    console.error("Admin promotion failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
