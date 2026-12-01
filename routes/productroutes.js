const express = require("express");

const {protect} = require('../middleware/authmiddleware');
const {admin} = require('../middleware/adminmiddleware');
const {getProduct , getProductById , createProduct , createProductReview , getProductReviewEligibility , getMyProductReviews , updateProduct , deleteProduct, searchProducts, getProductCategories} = require('../controller/productcontroller');

const multer = require('multer');
const upload = multer ({dest:'uploads/'});


const router = express.Router();
const productUploads = upload.fields([
    {name:"image", maxCount:1},
    {name:"gallery", maxCount:8},
]);
//all product
router.route('/').get(getProduct).post(protect , admin ,productUploads, createProduct);
router.get('/my-reviews', protect, getMyProductReviews);
router.get('/search', searchProducts);
router.get('/categories', getProductCategories);
// specific product
router.route('/:id').get(getProductById).put(protect , admin ,productUploads,updateProduct).delete(protect , admin , deleteProduct);
router.get('/:id/review-eligibility', protect, getProductReviewEligibility);
router.post('/:id/reviews', protect, createProductReview);

module.exports = router;