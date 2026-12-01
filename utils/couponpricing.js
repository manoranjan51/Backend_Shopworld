const mongoose = require("mongoose");
const Product = require("../model/Productmodel");

const pricingError = (message) => Object.assign(new Error(message), {statusCode:400});

const roundCurrency = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;
const PROMOTION_THRESHOLD = 3000;
const PROMOTION_DISCOUNT = 300;
const PROMOTION_CODE = "SHOP300";

const calculateCouponPricing = async (items, couponCode = "") => {
  if (!Array.isArray(items) || !items.length) {
    throw pricingError("Your bag is empty.");
  }
  if (items.some((item) => !item || typeof item !== "object" || !item.productId)) {
    throw pricingError("Each order item must include a product.");
  }

  const normalizedCode = String(couponCode || "").trim().toUpperCase();
  if (normalizedCode && !/^[A-Z0-9_-]{3,30}$/.test(normalizedCode)) {
    throw pricingError("Enter a valid coupon code.");
  }

  const productIds = items.map((item) => item?.productId).filter(Boolean);
  if (productIds.some((productId) => !mongoose.Types.ObjectId.isValid(String(productId)))) {
    throw pricingError("A product in your bag is invalid.");
  }
  const filter = {_id: {$in: productIds}};
  if (process.env.NODE_ENV === "production") filter.isTestProduct = {$ne:true};
  const products = await Product.find(filter).select(
    "_id name price stock sizeOptions couponCode discountPercent",
  );
  const productsById = new Map(products.map((product) => [String(product._id), product]));
  const quantitiesByProduct = new Map();

  for (const item of items) {
    const productId = String(item?.productId || "");
    const product = productsById.get(productId);
    if (!product) throw pricingError("A product in your bag is no longer available.");

    const quantity = Number(item.qty);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw pricingError("Product quantities must be whole numbers greater than zero.");
    }

    quantitiesByProduct.set(productId, (quantitiesByProduct.get(productId) || 0) + quantity);
    const sizes = product.sizeOptions || [];
    if ((sizes.length && !sizes.includes(item.size)) || (!sizes.length && item.size)) {
      throw pricingError(`Choose an available size for ${product.name}.`);
    }
  }

  for (const [productId, quantity] of quantitiesByProduct) {
    const product = productsById.get(productId);
    if (quantity > Number(product.stock)) {
      throw pricingError(Number(product.stock) <= 0
        ? `${product.name} is out of stock.`
        : `${product.name} no longer has enough stock.`);
    }
  }

  let couponMatchesProduct = false;
  let subtotalAmount = 0;
  let couponDiscountAmount = 0;
  const pricedItems = items.map((item) => {
    const product = productsById.get(String(item.productId));
    const originalPrice = Number(product.price);
    if (!Number.isFinite(originalPrice) || originalPrice <= 0) {
      throw pricingError(`${product.name} has an invalid price.`);
    }

    const productCoupon = String(product.couponCode || "").trim().toUpperCase();
    const discountPercent = normalizedCode && productCoupon === normalizedCode
      ? Number(product.discountPercent)
      : 0;
    if (discountPercent > 0) couponMatchesProduct = true;

    const price = roundCurrency(originalPrice * (1 - discountPercent / 100));
    const lineSubtotal = roundCurrency(originalPrice * Number(item.qty));
    const lineTotal = roundCurrency(price * Number(item.qty));
    const lineDiscount = roundCurrency(lineSubtotal - lineTotal);
    subtotalAmount += lineSubtotal;
    couponDiscountAmount += lineDiscount;

    return {
      productId: product._id,
      qty: Number(item.qty),
      price,
      originalPrice,
      discountPercent,
      discountAmount: lineDiscount,
      ...(item.size ? {size:item.size} : {}),
    };
  });

  if (normalizedCode && !couponMatchesProduct) {
    throw pricingError("That coupon is not valid for products in your bag.");
  }

  subtotalAmount = roundCurrency(subtotalAmount);
  couponDiscountAmount = roundCurrency(couponDiscountAmount);
  const promotionDiscountAmount = subtotalAmount >= PROMOTION_THRESHOLD
    ? Math.min(PROMOTION_DISCOUNT, roundCurrency(subtotalAmount - couponDiscountAmount))
    : 0;
  const discountAmount = roundCurrency(couponDiscountAmount + promotionDiscountAmount);
  const totalAmount = roundCurrency(subtotalAmount - discountAmount);
  if (totalAmount <= 0) {
    throw pricingError("The discounted order total must be greater than zero.");
  }

  return {
    items:pricedItems,
    subtotalAmount,
    couponDiscountAmount,
    promotionCode:promotionDiscountAmount > 0 ? PROMOTION_CODE : "",
    promotionDiscountAmount,
    discountAmount,
    totalAmount,
    couponCode:couponMatchesProduct ? normalizedCode : "",
  };
};

module.exports = calculateCouponPricing;
