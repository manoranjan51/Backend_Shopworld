const express = require('express');
const {protect, requirePurchaseAllowed} = require('../middleware/authmiddleware');
const {quoteOrder, createOrder , verifyPayment} = require("../controller/paymentcontroller");
const router = express.Router();

router.post('/quote', protect, requirePurchaseAllowed, quoteOrder);
router.post('/order', protect, requirePurchaseAllowed, createOrder);
router.post('/verify', protect, requirePurchaseAllowed, verifyPayment);

module.exports = router;