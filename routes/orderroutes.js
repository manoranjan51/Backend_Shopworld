const express = require('express');

const {protect, requirePurchaseAllowed} = require('../middleware/authmiddleware');
const {admin} = require('../middleware/adminmiddleware');

const {
  createOrders,
  getOrders,
  myOrders,
  customerOrderTracking,
  updateOrderStatus,
} = require('../controller/ordercontroller');

const router = express.Router();

router.route('/').post(protect, requirePurchaseAllowed, createOrders).get(protect , admin , getOrders);
router.route('/myorders').get(protect ,myOrders);
router.route('/:id/tracking').get(protect, customerOrderTracking);
router.route('/:id/status').put(protect , admin , updateOrderStatus);

module.exports = router;
