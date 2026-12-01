const test = require("node:test");
const assert = require("node:assert/strict");
const {createChatHandler} = require("../controller/chatbotcontroller");
const {createChatbotTools} = require("../utils/chatbottools");

const authenticatedUserId = "507f1f77bcf86cd799439011";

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

const makeRequest = (content, userId = authenticatedUserId, extraBody = {}) => ({
  user: userId ? {_id: userId} : null,
  body: {messages: [{role: "user", content}], ...extraBody},
});

const makeConversationRequest = (messages, context = {}, userId = authenticatedUserId) => ({
  user: userId ? {_id: userId} : null,
  body: {messages, context},
});

const makeTools = (execute) => ({
  definitions: [
    {type: "function", name: "get_my_orders", description: "private", parameters: {type: "object"}},
    {type: "function", name: "search_products", description: "public search", parameters: {type: "object"}},
    {type: "function", name: "get_product_information", description: "public product", parameters: {type: "object"}},
  ],
  execute,
});

test("general Gemini responses use sanitized input and do not send private tool declarations", async () => {
  let requestParameters;
  let toolsUserId;
  const handler = createChatHandler({
    getService: () => ({
      async createInteraction(parameters) {
        requestParameters = parameters;
        return {output_text: "Hello from Gemini."};
      },
    }),
    toolsFactory: ({userId}) => {
      toolsUserId = userId;
      return makeTools(async () => ({}));
    },
  });
  const response = makeResponse();

  await handler(makeRequest("Hello, contact me at jane@example.com"), response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.reply, "Hello from Gemini.");
  assert.equal(toolsUserId, authenticatedUserId);
  assert.deepEqual(requestParameters.tools.map((tool) => tool.name), ["search_products", "get_product_information"]);
  assert.equal(requestParameters.input[0].content[0].text.includes("jane@example.com"), false);
});

test("Gemini product function calls execute in the backend and return results for a final response", async () => {
  const calls = [];
  const executed = [];
  const handler = createChatHandler({
    getService: () => ({
      async createInteraction(parameters) {
        calls.push(parameters);
        if (calls.length === 1) {
          return {
            steps: [
              {type: "function_call", id: "call-search", name: "search_products", arguments: {query: "bag"}},
              {type: "function_call", id: "call-details", name: "get_product_information", arguments: {productId: "507f1f77bcf86cd799439011"}},
            ],
          };
        }
        return {output_text: "I found a ShopWorld bag."};
      },
    }),
    toolsFactory: () => makeTools(async (name, args) => {
      executed.push({name, args});
      return {name, available: true};
    }),
  });
  const response = makeResponse();

  await handler(makeRequest("Suggest a bag"), response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.reply, "I found a ShopWorld bag.");
  assert.deepEqual(executed.map((call) => call.name), ["search_products", "get_product_information"]);
  const functionResults = calls[1].input.filter((step) => step.type === "function_result");
  assert.equal(functionResults.length, 2);
  assert.equal(functionResults[0].call_id, "call-search");
  assert.deepEqual(JSON.parse(functionResults[0].result[0].text), {name: "search_products", available: true});
});

test("invalid Gemini tool arguments are validated before product database access", async () => {
  let queried = false;
  const ProductModel = {
    find() {
      queried = true;
      throw new Error("Should not query with an empty product search.");
    },
  };
  const tools = createChatbotTools({userId: authenticatedUserId, ProductModel});
  const calls = [];
  const handler = createChatHandler({
    getService: () => ({
      async createInteraction(parameters) {
        calls.push(parameters);
        return calls.length === 1
          ? {steps: [{type: "function_call", id: "call-invalid", name: "search_products", arguments: {query: ""}}]}
          : {output_text: "Please share a product name or category."};
      },
    }),
    toolsFactory: () => tools,
  });
  const response = makeResponse();

  await handler(makeRequest("Find a product"), response);

  assert.equal(response.statusCode, 200);
  assert.equal(queried, false);
  const result = calls[1].input.find((step) => step.type === "function_result");
  assert.deepEqual(JSON.parse(result.result[0].text), {error: "invalid_search_query"});
});

test("order tracking stays local and uses only the authenticated customer's ID", async () => {
  let toolUserId;
  let toolArguments;
  let geminiCalled = false;
  const handler = createChatHandler({
    getService: () => {
      geminiCalled = true;
      return null;
    },
    toolsFactory: ({userId}) => {
      toolUserId = userId;
      return makeTools(async (name, args) => {
        toolArguments = {name, args};
        return {
          orderReference: "#AABBCCDD",
          status: "shipped",
          placedAt: new Date("2026-01-01T00:00:00.000Z"),
        };
      });
    },
  });
  const response = makeResponse();

  await handler(makeRequest("Track order #AABBCCDD", authenticatedUserId, {customerId: "attacker-id"}), response);

  assert.equal(response.statusCode, 200);
  assert.equal(toolUserId, authenticatedUserId);
  assert.deepEqual(toolArguments, {name: "track_my_order", args: {orderId: "AABBCCDD"}});
  assert.equal(geminiCalled, false);
  assert.match(response.body.reply, /currently shipped/i);
});

test("payment lookups stay local and use the authenticated customer's order scope", async () => {
  let toolArguments;
  const handler = createChatHandler({
    getService: () => { throw new Error("Gemini must not receive private payment data."); },
    toolsFactory: () => makeTools(async (name, args) => {
      toolArguments = {name, args};
      return {orderReference: "#AABBCCDD", paymentStatus: "captured at checkout", paymentMode: "live"};
    }),
  });
  const response = makeResponse();

  await handler(makeRequest("Check payment for #AABBCCDD"), response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(toolArguments, {name: "get_my_payment_status", args: {orderId: "AABBCCDD"}});
  assert.match(response.body.reply, /captured at checkout/i);
});

test("chatbot answers tracking questions using current backend tracking fields", async () => {
  const toolCalls = [];
  const handler = createChatHandler({
    getService: () => { throw new Error("Private tracking data must not be sent to Gemini."); },
    toolsFactory: () => makeTools(async (name, args) => {
      toolCalls.push({name, args});
      return {
        orderReference: "#41A89560",
        status: "out_for_delivery",
        placedAt: new Date("2026-01-01T00:00:00.000Z"),
        courierName: "ShopWorld Courier",
        trackingNumber: "SW-12345",
        estimatedDeliveryDate: new Date("2026-01-10T00:00:00.000Z"),
        statusHistory: [{
          status: "out_for_delivery",
          message: "Your package is out with the courier.",
          updatedAt: new Date("2026-01-08T11:00:00.000Z"),
        }],
      };
    }),
  });
  const context = {activeOrderReference: "41A89560", activeOrderId: "507f1f77bcf86cd741a89560"};

  const courierResponse = makeResponse();
  await handler(makeRequest("Who is the courier?", authenticatedUserId, {context}), courierResponse);
  assert.equal(toolCalls[0].name, "track_my_order");
  assert.equal(toolCalls[0].args.orderId, context.activeOrderId);
  assert.match(courierResponse.body.reply, /ShopWorld Courier/);

  const trackingResponse = makeResponse();
  await handler(makeRequest("What is my tracking number?", authenticatedUserId, {context}), trackingResponse);
  assert.match(trackingResponse.body.reply, /SW-12345/);

  const updateResponse = makeResponse();
  await handler(makeRequest("What is the latest order update?", authenticatedUserId, {context}), updateResponse);
  assert.match(updateResponse.body.reply, /out with the courier/i);

  const estimateResponse = makeResponse();
  await handler(makeRequest("What is my delivery estimate?", authenticatedUserId, {context}), estimateResponse);
  assert.match(estimateResponse.body.reply, /10\/1\/2026/);
});

test("chatbot does not report Cash on Delivery as paid before collection", async () => {
  const handler = createChatHandler({
    getService: () => { throw new Error("Private payment data must not be sent to Gemini."); },
    toolsFactory: () => makeTools(async () => ({
      orderReference: "#41A89560",
      status: "pending",
      paymentMethod: "cod",
      paymentStatus: "pending",
    })),
  });
  const response = makeResponse();

  await handler(makeRequest("Is my payment successful?", authenticatedUserId, {
    context: {activeOrderReference: "41A89560", activeOrderId: "507f1f77bcf86cd741a89560"},
  }), response);

  assert.match(response.body.reply, /Cash on Delivery/i);
  assert.match(response.body.reply, /is pending/i);
  assert.doesNotMatch(response.body.reply, /confirmed/i);
});

test("order selection is retained for a payment follow-up without repeating the reference", async () => {
  const calls = [];
  const handler = createChatHandler({
    getService: () => { throw new Error("Private order data must not be sent to Gemini."); },
    toolsFactory: () => makeTools(async (name, args) => {
      calls.push({name, args});
      if (name === "get_my_orders") {
        return {orders: [{orderReference: "#41A89560", status: "pending", totalAmount: 1250}]};
      }
      if (name === "track_my_order") {
        return {
          orderId: "507f1f77bcf86cd741a89560",
          orderReference: "#41A89560",
          status: "pending",
          totalAmount: 1250,
          placedAt: new Date("2026-01-01T00:00:00.000Z"),
        };
      }
      return {
        orderId: "507f1f77bcf86cd741a89560",
        orderReference: "#41A89560",
        paymentStatus: "captured at checkout",
        paymentMode: "live",
      };
    }),
  });

  const listResponse = makeResponse();
  await handler(makeRequest("Where is my order?"), listResponse);
  assert.match(listResponse.body.reply, /#41A89560/);

  const selectionResponse = makeResponse();
  await handler(makeConversationRequest([
    {role: "user", content: "Where is my order?"},
    {role: "assistant", content: listResponse.body.reply},
    {role: "user", content: "41A89560"},
  ], listResponse.body.context), selectionResponse);
  assert.match(selectionResponse.body.reply, /currently pending/i);
  assert.deepEqual(selectionResponse.body.context, {
    activeOrderReference: "41A89560",
    activeOrderId: "507f1f77bcf86cd741a89560",
  });

  const paymentResponse = makeResponse();
  await handler(makeConversationRequest([
    {role: "user", content: "Is my payment successful?"},
  ], selectionResponse.body.context), paymentResponse);

  assert.equal(calls[2].name, "get_my_payment_status");
  assert.equal(calls[2].args.orderId, "507f1f77bcf86cd741a89560");
  assert.match(paymentResponse.body.reply, /captured at checkout/i);
});

test("active-order follow-ups retrieve current shipping and refund data", async () => {
  const calls = [];
  const handler = createChatHandler({
    getService: () => { throw new Error("Private order data must not be sent to Gemini."); },
    toolsFactory: () => makeTools(async (name, args) => {
      calls.push({name, args});
      if (name === "get_my_refund_status") {
        return {
          orderId: args.orderId,
          orderReference: "#41A89560",
          status: "shipped",
          refundStatusAvailable: false,
        };
      }
      return {
        orderId: args.orderId,
        orderReference: "#41A89560",
        status: "shipped",
        placedAt: new Date("2026-01-01T00:00:00.000Z"),
      };
    }),
  });
  const context = {activeOrderReference: "41A89560", activeOrderId: "507f1f77bcf86cd741a89560"};

  const shippingResponse = makeResponse();
  await handler(makeRequest("Has it shipped?", authenticatedUserId, {context}), shippingResponse);
  assert.equal(calls[0].name, "track_my_order");
  assert.equal(calls[0].args.orderId, context.activeOrderId);
  assert.match(shippingResponse.body.reply, /currently shipped/i);

  const refundResponse = makeResponse();
  await handler(makeRequest("What about my refund?", authenticatedUserId, {context}), refundResponse);
  assert.equal(calls[1].name, "get_my_refund_status");
  assert.equal(calls[1].args.orderId, context.activeOrderId);
  assert.match(refundResponse.body.reply, /does not currently store refund status/i);
  assert.match(refundResponse.body.reply, /#41A89560/);
});

test("switching orders replaces the active order context", async () => {
  let receivedOrderId;
  const handler = createChatHandler({
    getService: () => { throw new Error("Private order data must not be sent to Gemini."); },
    toolsFactory: () => makeTools(async (name, args) => {
      receivedOrderId = args.orderId;
      return {
        orderId: "507f1f77bcf86cd7bcc87a5c",
        orderReference: "#BCC87A5C",
        status: "delivered",
        placedAt: new Date("2026-01-01T00:00:00.000Z"),
      };
    }),
  });
  const response = makeResponse();

  await handler(makeRequest("Check BCC87A5C", authenticatedUserId, {
    context: {activeOrderReference: "41A89560", activeOrderId: "507f1f77bcf86cd741a89560"},
  }), response);

  assert.equal(receivedOrderId, "BCC87A5C");
  assert.deepEqual(response.body.context, {
    activeOrderReference: "BCC87A5C",
    activeOrderId: "507f1f77bcf86cd7bcc87a5c",
  });
  assert.match(response.body.reply, /#BCC87A5C is currently delivered/i);
});

test("product follow-ups receive recent product conversation and preserve order context", async () => {
  const interactions = [];
  const executed = [];
  const context = {activeOrderReference: "41A89560", activeOrderId: "507f1f77bcf86cd741a89560"};
  const handler = createChatHandler({
    getService: () => ({
      async createInteraction(parameters) {
        interactions.push(parameters);
        if (interactions.length === 1) {
          return {steps: [{
            type: "function_call",
            id: "product-search",
            name: "search_products",
            arguments: {query: "laptop"},
          }]};
        }
        return {output_text: "The laptop costs ₹50,000."};
      },
    }),
    toolsFactory: () => makeTools(async (name, args) => {
      executed.push({name, args});
      if (name === "track_my_order") {
        return {
          orderId: args.orderId,
          orderReference: "#41A89560",
          status: "shipped",
          placedAt: new Date("2026-01-01T00:00:00.000Z"),
        };
      }
      return {products: [{name: "ShopWorld laptop", price: 50000}]};
    }),
  });
  const response = makeResponse();

  await handler(makeConversationRequest([
    {role: "user", content: "Suggest a laptop"},
    {role: "assistant", content: "I found a ShopWorld laptop."},
    {role: "user", content: "What is its price?"},
  ], context), response);

  assert.equal(executed[0].name, "search_products");
  assert.equal(executed[0].args.query, "laptop");
  assert.match(interactions[0].input[0].content[0].text, /Customer: Suggest a laptop/);
  assert.match(interactions[0].input[0].content[0].text, /Assistant: I found a ShopWorld laptop/);
  assert.deepEqual(response.body.context, context);

  const orderResponse = makeResponse();
  await handler(makeConversationRequest([
    {role: "user", content: "Suggest a laptop"},
    {role: "assistant", content: "I found a ShopWorld laptop."},
    {role: "user", content: "What is its price?"},
    {role: "assistant", content: response.body.reply},
    {role: "user", content: "Is it shipped?"},
  ], response.body.context), orderResponse);

  assert.equal(executed[1].name, "track_my_order");
  assert.equal(executed[1].args.orderId, context.activeOrderId);
  assert.match(orderResponse.body.reply, /currently shipped/i);
});

test("ambiguous follow-up without conversation context asks for clarification", async () => {
  const handler = createChatHandler({
    getService: () => { throw new Error("Gemini is not needed for this clarification."); },
    toolsFactory: () => makeTools(async () => {
      throw new Error("No tool should run.");
    }),
  });
  const response = makeResponse();

  await handler(makeRequest("What about that?"), response);

  assert.match(response.body.reply, /what would you like me to clarify/i);

  const activeOrderResponse = makeResponse();
  await handler(makeRequest("What about that?", authenticatedUserId, {
    context: {activeOrderReference: "41A89560", activeOrderId: "507f1f77bcf86cd741a89560"},
  }), activeOrderResponse);
  assert.match(activeOrderResponse.body.reply, /what would you like to know about order #41A89560/i);
});

test("a bare order reference selects the order", async () => {
  let argumentsReceived;
  const handler = createChatHandler({
    getService: () => { throw new Error("Order lookups must not use Gemini."); },
    toolsFactory: () => makeTools(async (name, args) => {
      argumentsReceived = {name, args};
      return {
        orderId: "507f1f77bcf86cd741a89560",
        orderReference: "#41A89560",
        status: "pending",
        placedAt: new Date("2026-01-01T00:00:00.000Z"),
      };
    }),
  });
  const response = makeResponse();

  await handler(makeRequest("41A89560"), response);

  assert.deepEqual(argumentsReceived, {name: "track_my_order", args: {orderId: "41A89560"}});
  assert.equal(response.body.context.activeOrderReference, "41A89560");
});

test("Gemini failures return a generic provider error without exposing internals", async () => {
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const handler = createChatHandler({
      getService: () => ({
        async createInteraction() {
          throw new Error("private provider response details");
        },
      }),
      toolsFactory: () => makeTools(async () => ({})),
    });
    const response = makeResponse();

    await handler(makeRequest("Hello"), response);

    assert.equal(response.statusCode, 502);
    assert.equal(response.body.message.includes("private provider response details"), false);
  } finally {
    console.error = originalConsoleError;
  }
});
