const Razorpay = require("razorpay");
const crypto = require("crypto");

const paymentError = (message, statusCode) => Object.assign(new Error(message), {statusCode});

const verifyRazorpayPayment = async ({
  orderId,
  paymentId,
  signature,
  userId,
  expectedAmount,
}) => {
  if (![orderId, paymentId, signature].every((value) => typeof value === "string" && value.length > 0)) {
    throw paymentError("Payment verification data is incomplete.", 400);
  }
  if (!userId) {
    throw paymentError("Sign in is required to verify this payment.", 401);
  }
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw paymentError("Payment verification is not configured.", 503);
  }
  if (!/^[a-f\d]{64}$/i.test(signature)) {
    throw paymentError("Payment verification failed.", 400);
  }

  const generatedSignature = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest();
  const receivedSignature = Buffer.from(signature, "hex");
  if (receivedSignature.length !== generatedSignature.length
    || !crypto.timingSafeEqual(generatedSignature, receivedSignature)) {
    throw paymentError("Payment verification failed.", 400);
  }

  const razorpay = new Razorpay({
    key_id:process.env.RAZORPAY_KEY_ID,
    key_secret:process.env.RAZORPAY_KEY_SECRET,
  });

  let order;
  let payment;
  try {
    [order, payment] = await Promise.all([
      razorpay.orders.fetch(orderId),
      razorpay.payments.fetch(paymentId),
    ]);
  } catch {
    throw paymentError("We couldn't confirm this payment with Razorpay. Please try again.", 502);
  }

  if (String(order.notes?.shopworldUserId || "") !== String(userId)) {
    throw paymentError("This payment does not belong to your account.", 403);
  }
  if (payment.order_id !== orderId || payment.amount !== order.amount
    || payment.currency !== order.currency || order.currency !== "INR") {
    throw paymentError("The payment details do not match this order.", 400);
  }
  if (expectedAmount !== undefined && order.amount !== expectedAmount) {
    throw paymentError("The paid amount does not match your current order total.", 400);
  }

  if (payment.status === "authorized") {
    try {
      payment = await razorpay.payments.capture(paymentId, payment.amount, payment.currency);
    } catch {
      throw paymentError("Payment was authorized but could not be captured. Please contact support before retrying.", 502);
    }
  }
  if (payment.status !== "captured") {
    throw paymentError("Razorpay has not captured this payment.", 400);
  }

  return {order, payment};
};

module.exports = verifyRazorpayPayment;
