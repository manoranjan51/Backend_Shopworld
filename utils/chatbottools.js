const Order = require("../model/Ordermodel");
const Product = require("../model/Productmodel");

const ORDER_REFERENCE = /^(?:[a-f\d]{8}|[a-f\d]{24})$/i;
const PRODUCT_ID = /^[a-f\d]{24}$/i;

const TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_my_orders",
      description: "Retrieve the authenticated customer's five most recent ShopWorld orders.",
      parameters: {type: "object", properties: {}, required: [], additionalProperties: false},
    },
  },
  {
    type: "function",
    function: {
      name: "track_my_order",
      description: "Retrieve current status, payment state, courier, tracking number, estimated delivery date, and status history for an order owned by the authenticated customer.",
      parameters: {
        type: "object",
        properties: {orderId: {type: "string", description: "The order reference shown on the customer's order page."}},
        required: ["orderId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_my_payment_status",
      description: "Check the payment record for an order owned by the authenticated customer. The app records a payment only after Razorpay verification and capture during checkout; it does not store later gateway updates.",
      parameters: {
        type: "object",
        properties: {orderId: {type: "string", description: "The order reference shown on the customer's order page."}},
        required: ["orderId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_my_refund_status",
      description: "Verify the authenticated customer's order and check whether ShopWorld currently stores a refund status for it.",
      parameters: {
        type: "object",
        properties: {orderId: {type: "string", description: "The active order ID or reference."}},
        required: ["orderId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_products",
      description: "Search available ShopWorld products by name, category, or description for product information and recommendations.",
      parameters: {
        type: "object",
        properties: {query: {type: "string", description: "A short product name, type, or category to search for."}},
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_product_information",
      description: "Retrieve details for one ShopWorld product using its 24-character product ID.",
      parameters: {
        type: "object",
        properties: {productId: {type: "string", description: "The 24-character product ID."}},
        required: ["productId"],
        additionalProperties: false,
      },
    },
  },
];

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const orderReferenceFilter = (reference, userId) => {
  const normalized = typeof reference === "string"
    ? reference.trim().replace(/^#/, "").toLowerCase()
    : "";
  if (!ORDER_REFERENCE.test(normalized)) return null;

  if (normalized.length === 24) return {_id: normalized, user: userId};
  return {
    user: userId,
    $expr: {
      $eq: [
        {$substrBytes: [{$toString: "$_id"}, 16, 8]},
        normalized,
      ],
    },
  };
};

const formatOrder = (order) => ({
  orderId: String(order._id),
  orderReference: `#${String(order._id).slice(-8).toUpperCase()}`,
  status: order.status,
  placedAt: order.createdAt,
  totalAmount: order.totalAmount,
  items: (order.items || []).map((item) => ({
    name: item.productId && typeof item.productId === "object" ? item.productId.name : "ShopWorld product",
    quantity: item.qty,
  })),
});

const statusHistoryFor = (order) => {
  if (order.statusHistory?.length) return order.statusHistory.map((entry) => ({
    status: entry.status,
    message: entry.message,
    updatedAt: entry.updatedAt,
  }));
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

const createChatbotTools = ({userId, OrderModel = Order, ProductModel = Product, production = process.env.NODE_ENV === "production"}) => {
  const findOwnedOrder = async (reference) => {
    const filter = orderReferenceFilter(reference, userId);
    if (!filter) return {error: "invalid_order_reference"};

    let query;
    if (filter._id) {
      query = OrderModel.findOne(filter)
        .select("status totalAmount createdAt updatedAt paymentId paymentMode paymentMethod paymentStatus paymentVerifiedAt items courierName trackingNumber estimatedDeliveryDate statusHistory")
        .populate("items.productId", "name");
      const order = await query;
      return order ? {order} : {error: "order_not_found"};
    }

    const orders = await OrderModel.find(filter)
      .select("status totalAmount createdAt updatedAt paymentId paymentMode paymentMethod paymentStatus paymentVerifiedAt items courierName trackingNumber estimatedDeliveryDate statusHistory")
      .populate("items.productId", "name")
      .limit(2);
    if (orders.length > 1) return {error: "ambiguous_order_reference"};
    return orders.length ? {order: orders[0]} : {error: "order_not_found"};
  };

  const execute = async (name, args = {}) => {
    if (name === "get_my_orders") {
      const orders = await OrderModel.find({user: userId})
        .sort({createdAt: -1})
        .limit(5)
        .select("status totalAmount createdAt paymentId items")
        .populate("items.productId", "name");
      return {
        orders: orders.map((order) => ({
          ...formatOrder(order),
          paymentMethod: order.paymentMethod || "razorpay",
          paymentStatus: order.paymentStatus || (order.paymentId ? "confirmed" : "pending"),
        })),
      };
    }

    if (name === "track_my_order") {
      const result = await findOwnedOrder(args.orderId);
      if (!result.order) return result;
      return {
        ...formatOrder(result.order),
        paymentMethod: result.order.paymentMethod || "razorpay",
        paymentStatus: result.order.paymentStatus || (result.order.paymentId ? "confirmed" : "pending"),
        paymentVerifiedAt: result.order.paymentVerifiedAt || (result.order.paymentId ? result.order.createdAt : null),
        courierName: result.order.courierName || "",
        trackingNumber: result.order.trackingNumber || "",
        estimatedDeliveryDate: result.order.estimatedDeliveryDate || null,
        statusHistory: statusHistoryFor(result.order),
      };
    }

    if (name === "get_my_payment_status") {
      const result = await findOwnedOrder(args.orderId);
      if (!result.order) return result;
      return {
        orderId: String(result.order._id),
        orderReference: `#${String(result.order._id).slice(-8).toUpperCase()}`,
        status: result.order.status,
        paymentMethod: result.order.paymentMethod || "razorpay",
        paymentStatus: result.order.paymentStatus || (result.order.paymentId ? "confirmed" : "pending"),
        paymentMode: result.order.paymentMode || "unknown",
        paymentVerifiedAt: result.order.paymentVerifiedAt || (result.order.paymentId ? result.order.createdAt : null),
        note: "A ShopWorld order is recorded only after Razorpay verification and capture at checkout. The app does not store subsequent payment or refund status changes.",
      };
    }

    if (name === "get_my_refund_status") {
      const result = await findOwnedOrder(args.orderId);
      if (!result.order) return result;
      return {
        orderId: String(result.order._id),
        orderReference: `#${String(result.order._id).slice(-8).toUpperCase()}`,
        status: result.order.status,
        refundStatusAvailable: false,
        message: "The current ShopWorld app does not record or expose refund status.",
      };
    }

    if (name === "search_products") {
      const query = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
      if (!query) return {error: "invalid_search_query"};
      const term = new RegExp(escapeRegex(query), "i");
      const filter = {
        $or: [
          {name: term},
          {categeory: term},
          {description: term},
        ],
      };
      if (production) filter.isTestProduct = {$ne: true};

      const products = await ProductModel.find(filter)
        .select("name description price categeory stock sizeOptions couponCode discountPercent")
        .limit(5);
      return {
        products: products.map((product) => ({
          productId: String(product._id),
          name: product.name,
          category: product.categeory,
          description: String(product.description || "").slice(0, 500),
          price: product.price,
          inStock: Number(product.stock) > 0,
          sizes: product.sizeOptions || [],
          discountPercent: product.discountPercent || 0,
        })),
      };
    }

    if (name === "get_product_information") {
      const productId = typeof args.productId === "string" ? args.productId.trim() : "";
      if (!PRODUCT_ID.test(productId)) return {error: "invalid_product_id"};
      const filter = {_id: productId};
      if (production) filter.isTestProduct = {$ne: true};
      const product = await ProductModel.findOne(filter)
        .select("name description price categeory stock sizeOptions couponCode discountPercent");
      if (!product) return {error: "product_not_found"};
      return {
        productId: String(product._id),
        name: product.name,
        category: product.categeory,
        description: String(product.description || "").slice(0, 500),
        price: product.price,
        inStock: Number(product.stock) > 0,
        sizes: product.sizeOptions || [],
        discountPercent: product.discountPercent || 0,
      };
    }

    return {error: "unsupported_tool"};
  };

  return {
    definitions: TOOL_DEFINITIONS.map(({function: declaration}) => ({
      type: "function",
      name: declaration.name,
      description: declaration.description,
      parameters: declaration.parameters,
    })),
    execute,
  };
};

module.exports = {createChatbotTools, orderReferenceFilter};
