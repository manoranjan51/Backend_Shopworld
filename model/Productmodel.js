const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
    name:{
        type:String,
        required:true
    },
    description :{
        type:String,
        required:true
    },
    price:{
        type:Number,
        required:true
    },
    categeory:{
        type:String,
        required:true

    },
    stock:{
        type:Number,
        required:true
    },
    sizeOptions:{
        type:[String],
        default:[]
    },
    imageUrl:{
         type:String,
        required:true
    },
    additionalImages:{
        type:[String],
        default:[]
    },
    createAt:{
        type:String,
        default:Date.now
    },
    rating:{
        type:Number,
        default:0
    },
    numReviews:{
        type:Number, 
        default:0
    },
    reviews:[{
        user:{type:mongoose.Schema.Types.ObjectId, ref:'User', required:true},
        name:{type:String, required:true},
        rating:{type:Number, required:true, min:1, max:5},
        comment:{type:String, required:true, maxlength:2000},
        createdAt:{type:Date, default:Date.now}
    }],
    couponCode:{
        type:String,
        trim:true,
        uppercase:true,
        maxlength:30,
        default:""
    },
    discountPercent:{
        type:Number,
        min:0,
        max:99,
        default:0
    },
    isTestProduct:{
        type:Boolean,
        default:false
    }

});

const Product = mongoose.model('Product',productSchema);

module.exports = Product;    