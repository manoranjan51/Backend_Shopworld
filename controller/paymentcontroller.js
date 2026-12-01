const RazorPay = require('razorpay');
const crypto = require('crypto');
const calculateCouponPricing = require('../utils/couponpricing');
const verifyRazorpayPayment = require('../utils/verifyrazorpaypayment');
require('dotenv').config();

const quoteOrder = async (req, res) => {
    try {
        const pricing = await calculateCouponPricing(req.body?.items, req.body?.couponCode);
        res.json(pricing);
    } catch (error) {
        res.status(error.statusCode || 500).json({message:error.message || 'Unable to calculate order total'});
    }
};

const createOrder = async (req ,res)=>{
    try {
        if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
            return res.status(503).json({message:'Online payments are not configured'});
        }

        const pricing = await calculateCouponPricing(req.body?.items, req.body?.couponCode);

        const instance = new RazorPay({
            key_id:process.env.RAZORPAY_KEY_ID,
            key_secret:process.env.RAZORPAY_KEY_SECRET,
        });
        const options = {
            amount: Math.round(pricing.totalAmount * 100),
            currency:"INR",
            receipt:crypto.randomBytes(10).toString('hex'),
            notes:{shopworldUserId:String(req.user._id)},
        };
        const order = await instance.orders.create(options);
        res.status(200).json({...order, quote:pricing});
    } catch (error) {
        res.status(error.statusCode || 500).json({message:error.message || 'Server Error'});
    }
};

const verifyPayment = async (req ,res)=>{
    try {
        const {razorpay_order_id , razorpay_payment_id , razorpay_signature } = req.body || {};
        await verifyRazorpayPayment({
            orderId:razorpay_order_id,
            paymentId:razorpay_payment_id,
            signature:razorpay_signature,
            userId:req.user?._id,
        });
        return res.status(200).json({verified:true, message:'Payment verified successfully'});
    } catch (error) {
        return res.status(error.statusCode || 500).json({
            verified:false,
            message:error.message || 'Unable to verify payment',
        });
    }
};

module.exports = {quoteOrder, createOrder , verifyPayment};