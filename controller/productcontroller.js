const Product = require('../model/Productmodel');
const Order = require('../model/Ordermodel');
const cloudinary = require('../config/cloudinary');
const ALLOWED_SIZE_OPTIONS = ["XS", "S", "M", "L", "XL"];
const SEARCH_SORTS = {
    priceLowToHigh:{price:1, _id:1},
    priceHighToLow:{price:-1, _id:-1},
    newest:{createAt:-1, _id:-1},
    popularity:{numReviews:-1, rating:-1, _id:-1},
};
const SEARCH_PRODUCT_FIELDS = "name description categeory price stock imageUrl rating numReviews createAt";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseSearchNumber = (value, name, {integer = false, min = 0, max = Number.MAX_SAFE_INTEGER} = {}) => {
    if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value)) {
        throw Object.assign(new Error(`${name} must be a valid number.`), {statusCode:400});
    }
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
        throw Object.assign(new Error(`${name} is outside the supported range.`), {statusCode:400});
    }
    return number;
};

const createSearchProductsHandler = ({
    ProductModel = Product,
    production = process.env.NODE_ENV === "production",
} = {}) => async (req, res) => {
    try {
        const query = req.query || {};
        const allowedParameters = new Set(["q", "category", "minPrice", "maxPrice", "sort", "page", "limit", "inStock"]);
        if (Object.keys(query).some((key) => !allowedParameters.has(key))) {
            return res.status(400).json({message:"Unsupported product search parameter."});
        }
        for (const key of ["q", "category", "sort", "page", "limit", "inStock", "minPrice", "maxPrice"]) {
            if (query[key] !== undefined && typeof query[key] !== "string") {
                return res.status(400).json({message:`${key} must be a single value.`});
            }
        }

        const keyword = (query.q || "").trim();
        const category = (query.category || "").trim();
        if (keyword.length > 100) return res.status(400).json({message:"Search keyword must be 100 characters or fewer."});
        if (category.length > 80) return res.status(400).json({message:"Category must be 80 characters or fewer."});

        const sort = query.sort || "newest";
        if (!Object.prototype.hasOwnProperty.call(SEARCH_SORTS, sort)) {
            return res.status(400).json({message:"Choose a supported product sort order."});
        }
        const page = query.page === undefined ? 1 : parseSearchNumber(query.page, "Page", {integer:true, min:1, max:100000});
        const limit = query.limit === undefined ? 12 : parseSearchNumber(query.limit, "Limit", {integer:true, min:1, max:50});
        const minPrice = query.minPrice === undefined ? undefined : parseSearchNumber(query.minPrice, "Minimum price");
        const maxPrice = query.maxPrice === undefined ? undefined : parseSearchNumber(query.maxPrice, "Maximum price");
        if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
            return res.status(400).json({message:"Minimum price must be less than or equal to maximum price."});
        }
        if (query.inStock !== undefined && !["true", "false"].includes(query.inStock)) {
            return res.status(400).json({message:"inStock must be true or false."});
        }

        const filter = {};
        if (production) filter.isTestProduct = {$ne:true};
        if (keyword) {
            const expression = new RegExp(escapeRegex(keyword), "i");
            filter.$or = [{name:expression}, {description:expression}, {categeory:expression}];
        }
        if (category) filter.categeory = category;
        if (minPrice !== undefined || maxPrice !== undefined) {
            filter.price = {};
            if (minPrice !== undefined) filter.price.$gte = minPrice;
            if (maxPrice !== undefined) filter.price.$lte = maxPrice;
        }
        if (query.inStock === "true") filter.stock = {$gt:0};
        if (query.inStock === "false") filter.stock = 0;

        const [products, total] = await Promise.all([
            ProductModel.find(filter)
                .select(SEARCH_PRODUCT_FIELDS)
                .sort(SEARCH_SORTS[sort])
                .skip((page - 1) * limit)
                .limit(limit)
                .lean(),
            ProductModel.countDocuments(filter),
        ]);
        return res.json({
            products,
            pagination:{page, limit, total, totalPages:Math.ceil(total / limit)},
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({message:error.message});
        console.error("Product search failed:", error.message);
        return res.status(500).json({message:"Unable to search products right now."});
    }
};

const searchProducts = createSearchProductsHandler();

const getProductCategories = async (req, res) => {
    try {
        const filter = process.env.NODE_ENV === "production" ? {isTestProduct:{$ne:true}} : {};
        const categories = await Product.distinct("categeory", filter);
        return res.json(categories.filter((category) => typeof category === "string" && category.trim()).sort((a, b) => a.localeCompare(b)));
    } catch (error) {
        console.error("Product categories lookup failed:", error.message);
        return res.status(500).json({message:"Unable to load product categories right now."});
    }
};

const parseStock = (value) => {
    const stock = Number(value);
    if (!Number.isInteger(stock) || stock < 0) {
        throw Object.assign(
            new Error("Stock must be a whole number of zero or more."),
            {statusCode:400},
        );
    }
    return stock;
};

const parseSizeOptions = (value) => {
    if (value === undefined) return undefined;
    const sizes = Array.isArray(value)
        ? value
        : String(value).split(",");
    const normalized = [...new Set(sizes.map((size) => String(size).trim().toUpperCase()).filter(Boolean))];
    const invalid = normalized.filter((size) => !ALLOWED_SIZE_OPTIONS.includes(size));
    if (invalid.length) {
        throw Object.assign(
            new Error("Sizes can only be XS, S, M, L, or XL."),
            {statusCode:400},
        );
    }
    return ALLOWED_SIZE_OPTIONS.filter((size) => normalized.includes(size));
};

const parseCouponDetails = (codeValue, discountValue) => {
    const couponCode = String(codeValue || "").trim().toUpperCase();
    const discountPercent = discountValue === undefined || discountValue === "" ? 0 : Number(discountValue);

    if (!couponCode && discountPercent === 0) return {couponCode:"", discountPercent:0};
    if (!/^[A-Z0-9_-]{3,30}$/.test(couponCode)) {
        throw Object.assign(new Error("Coupon codes must be 3–30 letters, numbers, hyphens or underscores."), {statusCode:400});
    }
    if (!Number.isInteger(discountPercent) || discountPercent < 1 || discountPercent > 99) {
        throw Object.assign(new Error("Coupon discounts must be a whole percentage from 1 to 99."), {statusCode:400});
    }

    return {couponCode, discountPercent};
};

const getProduct = async (req , res)=>{
    try {
        const filter = process.env.NODE_ENV === 'production' ? {isTestProduct:{$ne:true}} : {};
        const [products, sales] = await Promise.all([
            Product.find(filter).select("-reviews"),
            Order.aggregate([
                {$match:{paymentMode:{$ne:"test"}}},
                {$unwind:"$items"},
                {$group:{_id:"$items.productId",unitsSold:{$sum:"$items.qty"}}},
            ]),
        ]);
        const unitsSoldByProduct = new Map(sales.map((item) => [String(item._id), item.unitsSold]));
        res.json(products.map((product) => ({
            ...product.toObject(),
            unitsSold:unitsSoldByProduct.get(String(product._id)) || 0,
        })));
    } catch (error) {
        res.status(500).json({message:'Server error'});
    }
};

const getProductById = async (req , res)=>{
    try {
        const filter = {_id:req.params.id};
        if (process.env.NODE_ENV === 'production') filter.isTestProduct = {$ne:true};
        const product = await Product.findOne(filter);
        if(product){
            res.json(product);
        } else{
            res.status(404).json({message:'Product not Found'});
        }
    } catch (error) {
        res.status(500).json({message:'Server error'});
    }
};

const createProduct = async (req ,res)=>{
    try {  
    const { name ,description , price , categeory , stock, sizeOptions, couponCode, discountPercent} = req.body;
    const parsedStock = parseStock(stock);
    const coupon = parseCouponDetails(couponCode, discountPercent);
    let imageUrl = '';
    let additionalImages = [];

    if(req.files?.image?.[0]){
        const result = await cloudinary.uploader.upload(req.files.image[0].path);
        imageUrl = result.secure_url;
    }
    if(req.files?.gallery?.length){
        const uploads = await Promise.all(req.files.gallery.map((file) => cloudinary.uploader.upload(file.path)));
        additionalImages = uploads.map((result) => result.secure_url);
    }
    const product = new Product ({
        name,
        description,
        price,
        categeory,
        stock:parsedStock,
        sizeOptions:parsedStock === 0 ? [] : (parseSizeOptions(sizeOptions) || []),
        ...coupon,
        imageUrl,
        additionalImages

    });
    const saveProduct = await product.save();
    res.status(201).json(saveProduct);
    }catch (error) {
       res.status(error.statusCode || 500).json({message:error.message}) 
    }
};

const updateProduct = async (req , res)=>{
    try {
        const {name , description , price , categeory , stock, sizeOptions, couponCode, discountPercent} = req.body || {};
        const product = await Product.findById(req.params.id);
        if(product){
            const parsedStock = stock !== undefined && stock !== null && String(stock).trim() !== ""
                ? parseStock(stock)
                : product.stock;
            const coupon = couponCode !== undefined || discountPercent !== undefined
                ? parseCouponDetails(couponCode ?? product.couponCode, discountPercent ?? product.discountPercent)
                : null;
            product.name = name || product.name;
            product.description = description || product.description;
            product.price = price || product.price;
            product.categeory = categeory || product.categeory;
            product.stock = parsedStock;
            if (parsedStock === 0) {
                product.sizeOptions = [];
            } else if (sizeOptions !== undefined) {
                product.sizeOptions = parseSizeOptions(sizeOptions);
            }
            if (coupon) {
                product.couponCode = coupon.couponCode;
                product.discountPercent = coupon.discountPercent;
            }

            if(req.file){
                const result = await cloudinary.uploader.upload(req.file.path);
                product.imageUrl = result.secure_url;
            };
            if(req.files?.image?.[0]){
                const result = await cloudinary.uploader.upload(req.files.image[0].path);
                product.imageUrl = result.secure_url;
            }
            if(req.files?.gallery?.length){
                const uploads = await Promise.all(req.files.gallery.map((file) => cloudinary.uploader.upload(file.path)));
                product.additionalImages = uploads.map((result) => result.secure_url);
            }
            const updatedProduct = await product.save();
            res.json(updatedProduct);
        }
        else{
            res.status(404).json({message:"Product not found"})
        }
    } catch (error) {
        res.status(error.statusCode || 500).json({message:error.message});
    }
};

const createProductReview = async (req, res) => {
    try {
        const rating = Number(req.body?.rating);
        const comment = String(req.body?.comment || "").trim();
        if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !comment || comment.length > 2000) {
            return res.status(400).json({message:"Provide a rating from 1 to 5 and a review up to 2,000 characters."});
        }

        const filter = {_id:req.params.id};
        if (process.env.NODE_ENV === "production") filter.isTestProduct = {$ne:true};
        const product = await Product.findOne(filter);
        if (!product) return res.status(404).json({message:"Product not found."});

        const deliveredOrder = await Order.exists({
            user:req.user._id,
            status:"delivered",
            "items.productId":product._id,
        });
        if (!deliveredOrder) {
            return res.status(403).json({message:"You can review this product after your order has been delivered."});
        }

        const existingReview = product.reviews.find((review) => String(review.user) === String(req.user._id));
        if (existingReview) {
            existingReview.name = req.user.name;
            existingReview.rating = rating;
            existingReview.comment = comment;
            existingReview.createdAt = new Date();
        } else {
            product.reviews.push({
                user:req.user._id,
                name:req.user.name,
                rating,
                comment,
            });
        }

        product.numReviews = product.reviews.length;
        product.rating = Number((product.reviews.reduce((sum, review) => sum + Number(review.rating), 0) / product.reviews.length).toFixed(1));
        await product.save();
        res.status(existingReview ? 200 : 201).json(product);
    } catch (error) {
        res.status(500).json({message:error.message || "We couldn't save your review."});
    }
};

const getProductReviewEligibility = async (req, res) => {
    try {
        const filter = {_id:req.params.id};
        if (process.env.NODE_ENV === "production") filter.isTestProduct = {$ne:true};
        const product = await Product.findOne(filter).select("_id");
        if (!product) return res.status(404).json({message:"Product not found."});

        const deliveredOrder = await Order.exists({
            user:req.user._id,
            status:"delivered",
            "items.productId":product._id,
        });
        return res.json({eligible:Boolean(deliveredOrder)});
    } catch (error) {
        const statusCode = error.name === "CastError" ? 400 : 500;
        return res.status(statusCode).json({message:error.message || "We couldn't check review eligibility."});
    }
};

const getMyProductReviews = async (req, res) => {
    try {
        const filter = {reviews:{$elemMatch:{user:req.user._id}}};
        if (process.env.NODE_ENV === "production") filter.isTestProduct = {$ne:true};
        const products = await Product.find(filter).select("name imageUrl reviews");
        const userId = String(req.user._id);
        const reviews = products.flatMap((product) => {
            const review = product.reviews.find((item) => String(item.user) === userId);
            return review ? [{
                _id:product._id,
                name:product.name,
                imageUrl:product.imageUrl,
                rating:review.rating,
                comment:review.comment,
                createdAt:review.createdAt,
            }] : [];
        });
        return res.json(reviews);
    } catch (error) {
        return res.status(500).json({message:error.message || "We couldn't load your reviews."});
    }
};

const deleteProduct = async (req , res)=>{
    try {
        const product = await Product.findById(req.params.id);
        if(product){
            await product.deleteOne();
            res.json({message:"Product Removed"});
        }else{
            res.status(404).json({message:'Prroduct not found'});
        }
    } catch (error) {
        res.status(500).json({message:"Server error"})
    }
};

module.exports = {
    createSearchProductsHandler,
    searchProducts,
    getProductCategories,
    getProduct,
    getProductById,
    createProduct,
    createProductReview,
    getProductReviewEligibility,
    getMyProductReviews,
    updateProduct,
    deleteProduct
};