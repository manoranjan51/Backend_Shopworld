const express = require("express");
const {protect} = require("../middleware/authmiddleware");
const {chat} = require("../controller/chatbotcontroller");

const router = express.Router();

router.post("/", protect, chat);

module.exports = router;
