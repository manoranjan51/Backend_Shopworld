const Order = require("../model/Ordermodel");
const Product = require("../model/Productmodel");
const calculateCouponPricing = require("../utils/couponpricing");
const verifyRazorpayPayment = require("../utils/verifyrazorpaypayment");
const sendmail = require("../utils/sendmail");

const ORDER_STATUSES = ["pending", "processing", "shipped", "out_for_delivery", "delivered", "cancelled"];
const STATUS_TRANSITIONS = {
  pending: ["processing", "cancelled"],
  processing: ["shipped", "cancelled"],
  shipped: ["out_for_delivery"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};
const MAX_COURIER_LENGTH = 100;
const MAX_TRACKING_LENGTH = 100;
const MAX_STATUS_MESSAGE_LENGTH = 500;

const adjustStock = async (ProductModel, items, multiplier) => {
  let rollbackError;
  for (const item of items) {
    try {
      await ProductModel.updateOne(
        {_id: item.productId},
        {$inc: {stock: item.qty * multiplier}},
      );
    } catch (error) {
      rollbackError = rollbackError || error;
    }
  }
  if (rollbackError) throw rollbackError;
};

const paymentStatusFor = (order) => order.paymentStatus || (order.paymentId ? "confirmed" : "pending");

const statusHistoryFor = (order) => {
  if (Array.isArray(order.statusHistory) && order.statusHistory.length) return order.statusHistory;
  const history = [{
    status: "pending",
    message: "Order placed",
    updatedAt: order.createdAt,
  }];
  if (order.status && order.status !== "pending") {
    history.push({
      status: order.status,
      message: `Order status is ${order.status.replace(/_/g, " ")}`,
      updatedAt: order.updatedAt || order.createdAt,
    });
  }
  return history;
};

const createOrdersHandler = ({
  OrderModel = Order,
  ProductModel = Product,
  calculatePricing = calculateCouponPricing,
  verifyPayment = verifyRazorpayPayment,
  sendEmail = sendmail,
  now = () => new Date(),
} = {}) => async (req, res) => {
  try {
    const body = req.body || {};
    const {
      items,
      totalAmount,
      address,
      paymentId,
      couponCode,
      razorpayOrderId,
      razorpaySignature,
    } = body;
    const paymentMethod = body.paymentMethod || "razorpay";

    if (!Array.isArray(items) || items.length === 0 || !totalAmount || !address
      || !["razorpay", "cod"].includes(paymentMethod)) {
      return res.status(400).json({message: "Provide valid order details and a supported payment method."});
    }

    const pricing = await calculatePricing(items, couponCode);
    if (!Number.isFinite(Number(totalAmount)) || Math.abs(Number(totalAmount) - pricing.totalAmount) > 0.01) {
      return res.status(400).json({message: "The order total changed. Please refresh checkout and try again."});
    }

    let paymentVerifiedAt;
    let paymentMode = "unknown";
    if (paymentMethod === "razorpay") {
      if (typeof paymentId !== "string" || typeof razorpayOrderId !== "string"
        || typeof razorpaySignature !== "string") {
        return res.status(400).json({message: "A verified payment is required to create an order."});
      }
      await verifyPayment({
        orderId: razorpayOrderId,
        paymentId,
        signature: razorpaySignature,
        userId: req.user._id,
        expectedAmount: Math.round(pricing.totalAmount * 100),
      });
      paymentVerifiedAt = now();
      paymentMode = process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") ? "test" : "live";

      const existingOrder = await OrderModel.findOne({razorpayOrderId});
      if (existingOrder) {
        if (String(existingOrder.user) === String(req.user._id)) {
          return res.status(200).json({message: "This order is already confirmed.", order: existingOrder});
        }
        return res.status(409).json({message: "This payment has already been used for an order."});
      }
    } else if (paymentId || razorpayOrderId || razorpaySignature) {
      return res.status(400).json({message: "Cash on Delivery orders cannot include gateway payment details."});
    }

    const order = new OrderModel({
      user: req.user._id,
      items: pricing.items,
      subtotalAmount: pricing.subtotalAmount,
      discountAmount: pricing.discountAmount,
      couponDiscountAmount: pricing.couponDiscountAmount,
      couponCode: pricing.couponCode,
      promotionCode: pricing.promotionCode,
      promotionDiscountAmount: pricing.promotionDiscountAmount,
      totalAmount: pricing.totalAmount,
      address,
      paymentMethod,
      paymentStatus: paymentMethod === "razorpay" ? "confirmed" : "pending",
      paymentVerifiedAt,
      paymentMode,
      ...(paymentMethod === "razorpay" ? {paymentId, razorpayOrderId} : {}),
      status: "pending",
      statusHistory: [{status: "pending", message: "Order placed", updatedAt: now()}],
    });

    const reducedItems = [];
    for (const item of pricing.items) {
      let result;
      try {
        result = await ProductModel.updateOne(
          {_id: item.productId, stock: {$gte: item.qty}},
          {$inc: {stock: -item.qty}},
        );
      } catch (error) {
        await adjustStock(ProductModel, reducedItems, 1);
        throw error;
      }
      if (result.matchedCount === 0) {
        await adjustStock(ProductModel, reducedItems, 1);
        return res.status(409).json({message: "An item in your order is out of stock."});
      }
      reducedItems.push(item);
    }

    try {
      await order.save();
    } catch (error) {
      await adjustStock(ProductModel, reducedItems, 1);
      if (error.code === 11000 && paymentMethod === "razorpay") {
        const duplicateOrder = await OrderModel.findOne({razorpayOrderId});
        if (duplicateOrder && String(duplicateOrder.user) === String(req.user._id)) {
          return res.status(200).json({message: "This order is already confirmed.", order: duplicateOrder});
        }
        return res.status(409).json({message: "This payment has already been used for an order."});
      }
      throw error;
    }

    const message = `Dear ${req.user.name},\n\nThank you for your order!
Your order has been successfully created with the following details:
\n\nOrder ID: ${order._id}\nSubtotal: INR ${pricing.subtotalAmount}\nDiscount: INR ${pricing.discountAmount}${pricing.promotionDiscountAmount ? `\nShop offer: -INR ${pricing.promotionDiscountAmount}` : ""}\nTotal Amount: INR ${pricing.totalAmount}${paymentMethod === "cod" ? "\nPayment method: Cash on Delivery (payment due on delivery)" : ""}${pricing.couponCode ? `\nCoupon: ${pricing.couponCode}` : ""}\nShipping Address:
${address.fullname}\n${address.street}\n${address.city}, ${address.postalcode}\n${address.country}\n\nWe will notify you once your order is shipped.\n\nBest regards,\nShopWorld Team.`;

    let responseMessage = "Order created successfully";
    try {
      await sendEmail(req.user.email, "Order Created", message);
    } catch (error) {
      console.error("Order confirmation email failed:", error.message);
      responseMessage = "Order created successfully, but we couldn't send a confirmation email. You can view the order in My orders.";
    }

    return res.status(201).json({message: responseMessage, order});
  } catch (error) {
    console.log(error);
    return res.status(error.statusCode || 500).json({message: error.message || "Error creating"});
  }
};

const myOrders = async (req, res) => {
  try {
    const orders = await Order.find({user: req.user._id}).populate("items.productId", "name price");
    res.json(orders.map((order) => ({
      ...order.toObject(),
      paymentStatus: paymentStatusFor(order),
      statusHistory: statusHistoryFor(order),
    })));
  } catch (error) {
    res.status(500).json({message: "Error fetching orders", error});
  }
};

const getOrders = async (req, res) => {
  try {
    const orders = await Order.find({})
      .sort({createdAt: -1})
      .populate("user", "name email")
      .populate("items.productId", "name");
    res.json(orders.map((order) => ({
      ...order.toObject(),
      paymentStatus: paymentStatusFor(order),
      statusHistory: statusHistoryFor(order),
    })));
  } catch (error) {
    res.status(500).json({message: "Error fetching orders", error});
  }
};

const createCustomerOrderTrackingHandler = ({OrderModel = Order} = {}) => async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id || "")) {
    return res.status(400).json({message: "Invalid order ID."});
  }
  try {
    const order = await OrderModel.findOne({_id: req.params.id, user: req.user._id})
      .populate("items.productId", "name");
    if (!order) return res.status(404).json({message: "Order not found."});
    return res.json({
      orderId: String(order._id),
      orderReference: `#${String(order._id).slice(-8).toUpperCase()}`,
      status: order.status,
      paymentMethod: order.paymentMethod || "razorpay",
      paymentStatus: paymentStatusFor(order),
      paymentVerifiedAt: order.paymentVerifiedAt || (order.paymentId ? order.createdAt : null),
      courierName: order.courierName || "",
      trackingNumber: order.trackingNumber || "",
      estimatedDeliveryDate: order.estimatedDeliveryDate || null,
      statusHistory: statusHistoryFor(order),
      createdAt: order.createdAt,
      totalAmount: order.totalAmount,
      items: (order.items || []).map((item) => ({
        name: item.productId?.name || "ShopWorld product",
        quantity: item.qty,
      })),
    });
  } catch (error) {
    return res.status(500).json({message: "Unable to retrieve order tracking."});
  }
};

const customerOrderTracking = createCustomerOrderTrackingHandler();

const createUpdateOrderStatusHandler = ({
  OrderModel = Order,
  ProductModel = Product,
  now = () => new Date(),
} = {}) => async (req, res) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id || "")) {
      return res.status(400).json({message: "Invalid order ID."});
    }

    const body = req.body || {};
    const allowedFields = new Set(["status", "courierName", "trackingNumber", "estimatedDeliveryDate", "message"]);
    if (Object.keys(body).some((key) => !allowedFields.has(key))) {
      return res.status(400).json({message: "Only order tracking fields can be updated."});
    }
    if (!Object.keys(body).length) return res.status(400).json({message: "Provide at least one tracking update."});

    const order = await OrderModel.findById(req.params.id);
    if (!order) return res.status(404).json({message: "Order not found."});

    const status = body.status || order.status;
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({message: "Choose a valid order status."});
    }
    if (status !== order.status && !STATUS_TRANSITIONS[order.status]?.includes(status)) {
      return res.status(400).json({
        message: `Order status cannot move from ${order.status} to ${status.replace(/_/g, " ")}.`,
      });
    }

    const cleanOptionalText = (value, fieldName, maxLength) => {
      if (value === undefined) return undefined;
      if (typeof value !== "string" || value.trim().length > maxLength) {
        throw Object.assign(new Error(`${fieldName} must be ${maxLength} characters or fewer.`), {statusCode: 400});
      }
      return value.trim();
    };
    const courierName = cleanOptionalText(body.courierName, "Courier name", MAX_COURIER_LENGTH);
    const trackingNumber = cleanOptionalText(body.trackingNumber, "Tracking number", MAX_TRACKING_LENGTH);
    const message = cleanOptionalText(body.message, "Status message", MAX_STATUS_MESSAGE_LENGTH);
    let estimatedDeliveryDate;
    if (body.estimatedDeliveryDate !== undefined) {
      if (body.estimatedDeliveryDate === "" || body.estimatedDeliveryDate === null) {
        estimatedDeliveryDate = null;
      } else {
        estimatedDeliveryDate = new Date(body.estimatedDeliveryDate);
        if (Number.isNaN(estimatedDeliveryDate.getTime())) {
          return res.status(400).json({message: "Enter a valid estimated delivery date."});
        }
      }
    }
    const changedStatus = status !== order.status;
    let changedTracking = false;
    if (courierName !== undefined && courierName !== (order.courierName || "")) {
      order.courierName = courierName;
      changedTracking = true;
    }
    if (trackingNumber !== undefined && trackingNumber !== (order.trackingNumber || "")) {
      order.trackingNumber = trackingNumber;
      changedTracking = true;
    }
    if (estimatedDeliveryDate !== undefined) {
      const currentDate = order.estimatedDeliveryDate ? new Date(order.estimatedDeliveryDate).getTime() : null;
      const requestedDate = estimatedDeliveryDate ? estimatedDeliveryDate.getTime() : null;
      if (currentDate !== requestedDate) {
        order.estimatedDeliveryDate = estimatedDeliveryDate;
        changedTracking = true;
      }
    }
    if (!changedStatus && !changedTracking && !message) {
      return res.status(400).json({message: "No tracking changes were provided."});
    }

    order.status = status;
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status,
      message: message || (changedStatus
        ? `Order status updated to ${status.replace(/_/g, " ")}`
        : "Order tracking details updated"),
      updatedAt: now(),
    });
    const restockedItems = [];
    if (changedStatus && status === "cancelled") {
      try {
        for (const item of order.items || []) {
          await ProductModel.updateOne({_id: item.productId}, {$inc: {stock: item.qty}});
          restockedItems.push(item);
        }
      } catch (error) {
        await adjustStock(ProductModel, restockedItems, -1);
        throw error;
      }
    }
    try {
      await order.save();
    } catch (error) {
      await adjustStock(ProductModel, restockedItems, -1);
      throw error;
    }
    return res.json({message: "Order tracking updated.", order});
  } catch (error) {
    const statusCode = error.statusCode || (error.name === "CastError" ? 400 : 500);
    return res.status(statusCode).json({message: error.message || "Error updating order tracking."});
  }
};

const createOrders = createOrdersHandler();
const updateOrderStatus = createUpdateOrderStatusHandler();

module.exports = {
  ORDER_STATUSES,
  STATUS_TRANSITIONS,
  paymentStatusFor,
  statusHistoryFor,
  createOrdersHandler,
  createCustomerOrderTrackingHandler,
  createUpdateOrderStatusHandler,
  createOrders,
  myOrders,
  getOrders,
  customerOrderTracking,
  updateOrderStatus,
};
