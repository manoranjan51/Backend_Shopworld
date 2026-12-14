const test = require("node:test");
const assert = require("node:assert/strict");
const {
  STATUS_TRANSITIONS,
  createOrdersHandler,
  createCustomerOrderTrackingHandler,
  createUpdateOrderStatusHandler,
} = require("../controller/ordercontroller");
const {admin} = require("../middleware/adminmiddleware");

const userId = "507f1f77bcf86cd799439011";
const orderId = "507f1f77bcf86cd7aabbccdd";
const pricing = {
  items: [{productId: "507f1f77bcf86cd799439022", qty: 1}],
  subtotalAmount: 100,
  discountAmount: 0,
  couponDiscountAmount: 0,
  couponCode: "",
  promotionCode: "",
  promotionDiscountAmount: 0,
  totalAmount: 100,
};

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const makeRequest = (params = {}, body = {}, user = {_id: userId}) => ({params, body, user});

test("new Razorpay order is recorded as paid only after payment verification", async () => {
  let verifiedPayment;
  let savedOrder;
  class OrderModel {
    constructor(value) {
      Object.assign(this, value);
      this._id = orderId;
    }

    async save() {
      savedOrder = this;
    }

    static async findOne() {
      return null;
    }
  }
  const handler = createOrdersHandler({
    OrderModel,
    ProductModel: {updateOne: async () => ({matchedCount: 1})},
    calculatePricing: async () => pricing,
    verifyPayment: async (value) => { verifiedPayment = value; },
    sendEmail: async () => {},
    now: () => new Date("2026-01-02T03:04:05.000Z"),
  });
  const response = makeResponse();

  await handler(makeRequest({}, {
    items: pricing.items,
    totalAmount: 100,
    address: {fullname: "Customer"},
    paymentId: "pay_verified",
    razorpayOrderId: "order_verified",
    razorpaySignature: "signature",
  }), response);

  assert.equal(response.statusCode, 201);
  assert.equal(verifiedPayment.userId, userId);
  assert.equal(verifiedPayment.expectedAmount, 10000);
  assert.equal(savedOrder.status, "pending");
  assert.equal(savedOrder.paymentStatus, "confirmed");
  assert.equal(savedOrder.paymentVerifiedAt.toISOString(), "2026-01-02T03:04:05.000Z");
  assert.deepEqual(savedOrder.statusHistory[0], {
    status: "pending",
    message: "Order placed",
    updatedAt: new Date("2026-01-02T03:04:05.000Z"),
  });
});

test("Cash on Delivery creates a pending payment order without calling Razorpay", async () => {
  let savedOrder;
  class OrderModel {
    constructor(value) {
      Object.assign(this, value);
      this._id = orderId;
    }

    async save() {
      savedOrder = this;
    }
  }
  const handler = createOrdersHandler({
    OrderModel,
    ProductModel: {updateOne: async () => ({matchedCount: 1})},
    calculatePricing: async () => pricing,
    verifyPayment: async () => { throw new Error("COD must not call Razorpay."); },
    sendEmail: async () => {},
  });
  const response = makeResponse();

  await handler(makeRequest({}, {
    items: pricing.items,
    totalAmount: 100,
    address: {fullname: "Customer"},
    paymentMethod: "cod",
  }), response);

  assert.equal(response.statusCode, 201);
  assert.equal(savedOrder.paymentMethod, "cod");
  assert.equal(savedOrder.paymentStatus, "pending");
  assert.equal(savedOrder.paymentVerifiedAt, undefined);
  assert.equal(savedOrder.paymentId, undefined);
});

test("admin tracking updates enforce valid stage transitions and append history", async () => {
  const order = {
    _id: orderId,
    status: "pending",
    statusHistory: [{status: "pending", message: "Order placed", updatedAt: new Date("2026-01-01T00:00:00.000Z")}],
    async save() {},
  };
  const handler = createUpdateOrderStatusHandler({
    OrderModel: {findById: async () => order},
    now: () => new Date("2026-01-02T03:04:05.000Z"),
  });

  for (const status of ["processing", "shipped", "out_for_delivery", "delivered"]) {
    const response = makeResponse();
    const body = {status, message: `Status changed to ${status}`};
    if (status === "shipped") {
      body.courierName = "ShopWorld Courier";
      body.trackingNumber = "SW-12345";
      body.estimatedDeliveryDate = "2026-01-10T00:00:00.000Z";
    }
    await handler(makeRequest({id: orderId}, body), response);
    assert.equal(response.statusCode, 200);
  }

  assert.equal(order.status, "delivered");
  assert.equal(order.courierName, "ShopWorld Courier");
  assert.equal(order.trackingNumber, "SW-12345");
  assert.equal(order.statusHistory.length, 5);
  assert.equal(order.statusHistory[4].updatedAt.toISOString(), "2026-01-02T03:04:05.000Z");
  assert.deepEqual(STATUS_TRANSITIONS.delivered, []);
});

test("admin cannot skip stages, edit payment status, or provide invalid tracking data", async () => {
  const order = {status: "pending", statusHistory: [], async save() {}};
  const handler = createUpdateOrderStatusHandler({OrderModel: {findById: async () => order}});

  const skippedStageResponse = makeResponse();
  await handler(makeRequest({id: orderId}, {status: "shipped"}), skippedStageResponse);
  assert.equal(skippedStageResponse.statusCode, 400);

  const paymentEditResponse = makeResponse();
  await handler(makeRequest({id: orderId}, {paymentStatus: "confirmed"}), paymentEditResponse);
  assert.equal(paymentEditResponse.statusCode, 400);

  const invalidTrackingResponse = makeResponse();
  await handler(makeRequest({id: orderId}, {trackingNumber: "x".repeat(101)}), invalidTrackingResponse);
  assert.equal(invalidTrackingResponse.statusCode, 400);
});

test("customer tracking query includes the JWT user's ID and hides orders they do not own", async () => {
  let filter;
  const handler = createCustomerOrderTrackingHandler({
    OrderModel: {
      findOne(query) {
        filter = query;
        return {
          populate: async () => null,
        };
      },
    },
  });
  const response = makeResponse();

  await handler(makeRequest({id: orderId}, {}, {_id: userId}), response);

  assert.deepEqual(filter, {_id: orderId, user: userId});
  assert.equal(response.statusCode, 404);
  assert.match(response.body.message, /not found/i);
});

test("customer tracking returns order history and payment independently", async () => {
  let filter;
  const handler = createCustomerOrderTrackingHandler({
    OrderModel: {
      findOne(query) {
        filter = query;
        return {
          populate: async () => ({
            _id: orderId,
            status: "shipped",
            paymentMethod: "razorpay",
            paymentStatus: "confirmed",
            paymentVerifiedAt: new Date("2026-01-02T03:04:05.000Z"),
            courierName: "ShopWorld Courier",
            trackingNumber: "SW-12345",
            estimatedDeliveryDate: new Date("2026-01-10T00:00:00.000Z"),
            statusHistory: [{status: "shipped", message: "Parcel dispatched", updatedAt: new Date("2026-01-05T00:00:00.000Z")}],
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            totalAmount: 100,
            items: [{productId: {name: "ShopWorld laptop"}, qty: 1}],
          }),
        };
      },
    },
  });
  const response = makeResponse();

  await handler(makeRequest({id: orderId}, {}, {_id: userId}), response);

  assert.deepEqual(filter, {_id: orderId, user: userId});
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.status, "shipped");
  assert.equal(response.body.paymentStatus, "confirmed");
  assert.equal(response.body.trackingNumber, "SW-12345");
  assert.deepEqual(response.body.items, [{name: "ShopWorld laptop", quantity: 1}]);
});

test("normal users are rejected by the existing admin authorization middleware", () => {
  let nextCalled = false;
  const response = makeResponse();

  admin({user: {_id: userId, role: "customer"}}, response, () => { nextCalled = true; });

  assert.equal(response.statusCode, 403);
  assert.equal(nextCalled, false);
});

const makeProductModel = (stockById) => ({
  async updateOne(filter, update) {
    const productId = String(filter._id);
    if (!stockById.has(productId)
      || (filter.stock && stockById.get(productId) < filter.stock.$gte)) {
      return {matchedCount: 0};
    }
    stockById.set(productId, stockById.get(productId) + update.$inc.stock);
    return {matchedCount: 1};
  },
});

test("stock is reduced after a successful order", async () => {
  const productId = pricing.items[0].productId;
  const stock = new Map([[productId, 3]]);
  class OrderModel {
    constructor(value) {
      Object.assign(this, value);
    }

    async save() {}
  }
  const handler = createOrdersHandler({
    OrderModel,
    ProductModel: makeProductModel(stock),
    calculatePricing: async () => pricing,
    sendEmail: async () => {},
  });
  const response = makeResponse();

  await handler(makeRequest({}, {
    items: pricing.items,
    totalAmount: 100,
    address: {fullname: "Customer"},
    paymentMethod: "cod",
  }), response);

  assert.equal(response.statusCode, 201);
  assert.equal(stock.get(productId), 2);
});

test("order is rejected with 409 and stock is unchanged when an item is unavailable", async () => {
  const firstProductId = pricing.items[0].productId;
  const secondProductId = "507f1f77bcf86cd799439033";
  const orderPricing = {...pricing, items: [
    {productId: firstProductId, qty: 1},
    {productId: secondProductId, qty: 1},
  ]};
  const stock = new Map([[firstProductId, 3], [secondProductId, 0]]);
  let saved = false;
  class OrderModel {
    constructor(value) {
      Object.assign(this, value);
    }

    async save() {
      saved = true;
    }
  }
  const handler = createOrdersHandler({
    OrderModel,
    ProductModel: makeProductModel(stock),
    calculatePricing: async () => orderPricing,
    sendEmail: async () => {},
  });
  const response = makeResponse();

  await handler(makeRequest({}, {
    items: orderPricing.items,
    totalAmount: 100,
    address: {fullname: "Customer"},
    paymentMethod: "cod",
  }), response);

  assert.equal(response.statusCode, 409);
  assert.equal(stock.get(firstProductId), 3);
  assert.equal(stock.get(secondProductId), 0);
  assert.equal(saved, false);
});

test("stock is restored when saving the order fails", async () => {
  const productId = pricing.items[0].productId;
  const stock = new Map([[productId, 3]]);
  class OrderModel {
    constructor(value) {
      Object.assign(this, value);
    }

    async save() {
      throw new Error("Order save failed.");
    }
  }
  const handler = createOrdersHandler({
    OrderModel,
    ProductModel: makeProductModel(stock),
    calculatePricing: async () => pricing,
    sendEmail: async () => {},
  });
  const response = makeResponse();

  await handler(makeRequest({}, {
    items: pricing.items,
    totalAmount: 100,
    address: {fullname: "Customer"},
    paymentMethod: "cod",
  }), response);

  assert.equal(response.statusCode, 500);
  assert.equal(stock.get(productId), 3);
});

test("stock is restored only once when an order is cancelled", async () => {
  const productId = pricing.items[0].productId;
  const stock = new Map([[productId, 3]]);
  const order = {
    status: "pending",
    items: [{productId, qty: 2}],
    statusHistory: [],
    async save() {},
  };
  const handler = createUpdateOrderStatusHandler({
    OrderModel: {findById: async () => order},
    ProductModel: makeProductModel(stock),
  });
  const response = makeResponse();

  await handler(makeRequest({id: orderId}, {status: "cancelled"}), response);

  assert.equal(response.statusCode, 200);
  assert.equal(stock.get(productId), 5);
  const repeatedResponse = makeResponse();
  await handler(makeRequest({id: orderId}, {status: "cancelled"}), repeatedResponse);
  assert.equal(repeatedResponse.statusCode, 400);
  assert.equal(stock.get(productId), 5);
});
