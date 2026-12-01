const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
    user: {type:mongoose.Schema.Types.ObjectId, ref:'User',required:true},

    items:[
        {
            productId:{type: mongoose.Schema.Types.ObjectId, ref:'Product', required:true},
            qty:{type:Number , required:true, min:1},
            price:{type:Number , required:true},
            originalPrice:{type:Number},
            discountPercent:{type:Number, min:0, max:99},
            size:{type:String}
        }
    ],
    subtotalAmount:{type:Number, required:true},
    discountAmount:{type:Number, default:0},
    couponDiscountAmount:{type:Number, default:0},
    couponCode:{type:String, default:""},
    promotionCode:{type:String, default:""},
    promotionDiscountAmount:{type:Number, default:0},
    totalAmount:{type:Number , required:true},
    address:{
        fullname:{type:String,required:true},
        street:{type:String,required:true},
        city:{type:String,required:true},
        postalcode:{type:String,required:true},
        country:{type:String,required:true}
    },
    paymentId:{type:String},
    razorpayOrderId:{type:String, unique:true, sparse:true},
    paymentMode:{type:String,enum:['test','live','unknown'],default:'unknown'},
    paymentMethod:{type:String,enum:['razorpay','cod'],default:'razorpay'},
    paymentStatus:{type:String,enum:['pending','confirmed','failed','refund_processing','refunded']},
    paymentVerifiedAt:{type:Date},
    status:{type:String,enum:['pending','processing','shipped','out_for_delivery','delivered','cancelled'],default:'pending'},
    courierName:{type:String,trim:true,maxlength:100},
    trackingNumber:{type:String,trim:true,maxlength:100},
    estimatedDeliveryDate:{type:Date},
    statusHistory:[{
        status:{type:String,enum:['pending','processing','shipped','out_for_delivery','delivered','cancelled'],required:true},
        message:{type:String,trim:true,maxlength:500,required:true},
        updatedAt:{type:Date,default:Date.now,required:true}
    }]

},{timestamps:true});

module.exports = mongoose.model('Order',orderSchema);