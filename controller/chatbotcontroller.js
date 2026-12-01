const {getGeminiService} = require("../services/geminiservice");
const {createChatbotTools} = require("../utils/chatbottools");

const SYSTEM_PROMPT = `You are ShopWorld's friendly, professional customer support assistant. Use concise, helpful language.

Conversation handling:
- Use the recent non-account conversation to understand product follow-ups such as "what is its price?". For product facts, always use the product tools and rely only on their current results.
- The backend resolves order follow-ups against the authenticated customer's current order. Do not infer private order facts from conversation text.
- If the conversation does not make the subject clear, ask one short clarification question.

Security and accuracy:
- The backend handles order, payment, and refund requests with server-side tools. Never ask for or use another customer's account details.
- Never invent order IDs, statuses, payment results, product details, tracking information, or dates. Only state private facts supplied by the backend for the current request.
- The displayed order reference is the last 8 characters of the customer's MongoDB order ID. Ask the customer to share that reference or offer to list their recent orders.
- If an order lookup returns not found, say you could not find that order in this account. Do not imply whether it belongs to someone else. If a reference is ambiguous or invalid, ask the customer to check the reference on their Orders page.

ShopWorld facts and policies from the current application:
- Order delivery stages are pending (order placed), processing, shipped, out for delivery, delivered, and cancelled. Payment status is separate.
- The backend tracking tool can return the current order status, courier, tracking number, estimated delivery date, and status history. Mention those values only when returned by the tool; never promise an unrecorded date or invent tracking details.
- Razorpay payment is confirmed only after the backend verifies and captures it. Cash on Delivery orders remain payment-pending; this app does not provide a payment collection confirmation workflow.
- The app does not implement cancellation outcomes or refund status tracking. Do not claim an order can be cancelled or a refund is approved, pending, or complete. For cancellation or refund requests, direct the customer to support as soon as possible.
- Return guidance shown in the account page: contact support with the order number and item details. Eligibility and next steps can vary by order; wait for instructions before sending an item back. Do not invent a return window or guarantee eligibility.
- No fixed shipping time or shipping policy is published in the app. Be transparent and direct questions about delivery timing to support.
- Support email: support@shopworld.com.

Private order, payment, and refund requests are handled directly by the backend and are not sent to you. For general questions, answer from the ShopWorld facts above. For product data, use the public product tools and rely only on their results. If the app does not provide the requested information, say so plainly and offer the support email.`;

const MAX_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 1200;
const MAX_CONTEXT_LENGTH = 6000;
const PRIVATE_TOOL_NAMES = new Set([
  "get_my_orders",
  "track_my_order",
  "get_my_payment_status",
  "get_my_refund_status",
]);
const PUBLIC_TOOL_NAMES = new Set(["search_products", "get_product_information"]);
const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_CALLS = 8;

const normalizeMessages = (value) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) return null;
  const messages = [];
  let totalLength = 0;
  for (const message of value) {
    if (!message || !["user", "assistant"].includes(message.role)
      || typeof message.content !== "string") return null;
    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_LENGTH) return null;
    totalLength += content.length;
    if (totalLength > MAX_CONTEXT_LENGTH) return null;
    messages.push({role: message.role, content});
  }
  if (messages[messages.length - 1].role !== "user") return null;
  return messages;
};

const requiredToolFor = (message, context = {}) => {
  const text = message.toLowerCase();
  const hasOrderReference = Boolean(extractOrderReference(message));
  const hasActiveOrder = Boolean(context.activeOrderReference || context.activeOrderId);
  const hasProductId = /\b[a-f\d]{24}\b/i.test(message);
  if (/\b(?:my )?(?:other|another) order\b|\bshow me my other order\b/i.test(text)) return "get_my_orders";
  if (/^#?(?:[a-f\d]{8}|[a-f\d]{24})$/i.test(message.trim())) return "track_my_order";
  if (/\b(refund|reimburse|money back)\b/i.test(text)) {
    return hasOrderReference || hasActiveOrder ? "get_my_refund_status" : "get_my_orders";
  }
  if (/\b(payment|paid|charge|charged|transaction)\b/i.test(text)) {
    return hasOrderReference || hasActiveOrder ? "get_my_payment_status" : "get_my_orders";
  }
  if (/\b(order|track|tracking|tracking number|courier|shipment|shipped|dispatched|delivered|out for delivery|latest update|estimated delivery|delivery estimate|delivery date|status|state|cancel(?:lation)?|total amount|amount)\b/i.test(text)
    || /\b(?:where is my (?:package|parcel|delivery)|where is it|when will it arrive|hasn't arrived|haven't received|not received|is it delivered|who is delivering)\b/i.test(text)) {
    return hasOrderReference || hasActiveOrder ? "track_my_order" : "get_my_orders";
  }
  if (/\b(product|item|laptop|phone|price|stock|availability|recommend|suggest|looking for)\b/i.test(text)) {
    return hasProductId ? "get_product_information" : "search_products";
  }
  if (hasOrderReference && /\b(check|switch|about|order)\b/i.test(text)) return "track_my_order";
  return null;
};

const extractOrderReference = (message) => message.match(/\b(?:[a-f\d]{24}|#?[a-f\d]{8})\b/i)?.[0] || "";
const extractProductId = (message) => message.match(/\b[a-f\d]{24}\b/i)?.[0] || "";
const normalizeOrderContext = (value) => {
  const context = value && typeof value === "object" ? value : {};
  const orderReference = typeof context.activeOrderReference === "string"
    && /^(?:#?[a-f\d]{8}|[a-f\d]{24})$/i.test(context.activeOrderReference.trim())
    ? context.activeOrderReference.trim().replace(/^#/, "").toUpperCase()
    : "";
  const orderId = typeof context.activeOrderId === "string" && /^[a-f\d]{24}$/i.test(context.activeOrderId.trim())
    ? context.activeOrderId.trim()
    : "";
  const idsMatch = !orderId || !orderReference || (
    orderReference.length === 24
      ? orderReference.toLowerCase() === orderId.toLowerCase()
      : orderId.slice(-8).toUpperCase() === orderReference.replace(/^#/, "").toUpperCase()
  );
  return {
    activeOrderReference: orderReference,
    activeOrderId: idsMatch ? orderId : "",
  };
};

const inferOrderContext = (messages, suppliedContext) => {
  const context = normalizeOrderContext(suppliedContext);
  if (context.activeOrderReference || context.activeOrderId) return context;

  for (const message of messages.slice(0, -1).reverse()) {
    if (message.role !== "user") continue;
    const reference = extractOrderReference(message.content);
    if (reference && (requiredToolFor(message.content) === "track_my_order"
      || /\b(order|payment|refund|track|tracking|shipped|cancel)\b/i.test(message.content))) {
      return {
        activeOrderReference: reference.replace(/^#/, "").toUpperCase(),
        activeOrderId: "",
      };
    }
  }
  return context;
};

const hasProductConversation = (messages) => messages.slice(0, -1).some((message) => (
  message.role === "user"
  && /\b(product|item|laptop|phone|price|stock|availability|recommend|suggest|looking for)\b/i.test(message.content)
));

const isPrivateConversationMessage = (message) => (
  /\b(order|payment|paid|charge|transaction|refund|cancel|delivery|shipped|tracking|tracking number|amount)\b/i.test(message)
  || /\b(?:[a-f\d]{24}|#?[a-f\d]{8})\b/i.test(message)
);

const createGeminiInput = (messages) => {
  const previousMessages = messages.slice(0, -1)
    .filter(({content}) => !isPrivateConversationMessage(content))
    .slice(-6)
    .map(({role, content}) => `${role === "user" ? "Customer" : "Assistant"}: ${sanitizeForAI(content)}`)
    .filter((message) => !message.endsWith(": "));
  const latestMessage = sanitizeForAI(messages[messages.length - 1].content);
  return previousMessages.length
    ? `Recent conversation:\n${previousMessages.join("\n")}\nCustomer: ${latestMessage}`
    : latestMessage;
};

const isUnresolvedAmbiguousFollowUp = (message) => (
  /^(?:what about (?:it|that)|what does that mean|can you explain that|is that right)\??$/i.test(message.trim())
);

const sanitizeForAI = (message) => message
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email removed]")
  .replace(/\bBearer\s+[A-Z\d._~+/-]+=*/gi, "Bearer [token removed]")
  .replace(/\b(password|passcode|secret|api[\s_-]?key|token)\b\s*[:=]?\s*["']?[\w./+=-]{6,}/gi, "$1 [credential removed]")
  .replace(/\b(?:pay|order|rzp)_[a-z\d]+\b/gi, "[payment reference removed]")
  .replace(/\b(?:[a-f\d]{24}|#?[a-f\d]{8})\b/gi, "[order reference removed]")
  .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number removed]")
  .trim();

const formatPrice = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
}).format(Number(value) || 0);

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "date unavailable" : date.toLocaleDateString("en-IN");
};

const formatDateTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "time unavailable" : date.toLocaleString("en-IN");
};

const formatProductReply = (result) => {
  if (result.error || !result.name) return "I couldn't find that product in the ShopWorld collection. Please check the product details or email support@shopworld.com.";
  const stock = result.inStock ? "in stock" : "currently out of stock";
  const sizes = result.sizes?.length ? ` Available sizes: ${result.sizes.join(", ")}.` : "";
  const discount = Number(result.discountPercent) > 0 ? ` It has a ${result.discountPercent}% listed discount.` : "";
  return `${result.name} (${result.category}) is ${formatPrice(result.price)} and is ${stock}.${sizes}${discount}${result.description ? ` ${result.description}` : ""}`;
};

const knownSupportReply = (message) => {
  if (/\breturn\b/i.test(message) && !/\brefund\b/i.test(message)) {
    return "For return assistance, contact support@shopworld.com with your order number and item details. Eligibility and next steps can vary by order; please wait for instructions before sending an item back.";
  }
  if (/\b(shipping time|how long (?:does )?shipping take|fixed shipping time|shipping policy|delivery time)\b/i.test(message)
    && !/\b(status|track|tracking|where is my|order|my delivery|when will (?:it|my order) arrive)\b/i.test(message)) {
    return "ShopWorld does not publish a fixed shipping time or delivery estimate. You can see the stored order status on your Orders page, and the order email says we'll notify you once it ships. For delivery questions, contact support@shopworld.com.";
  }
  if (/\b(contact|email)\b.*\b(support|help)\b/i.test(message)) {
    return "You can reach ShopWorld support at support@shopworld.com. For order or return help, include your order number and item details.";
  }
  return "";
};

const formatPrivateToolReply = (toolName, result, userMessage) => {
  const cancellationRequested = /\bcancel(?:lation)?\b/i.test(userMessage);
  if (toolName === "get_my_refund_status") {
    if (result.error || !result.orderReference) {
      return "I couldn't find that order in your account. Please check the reference on your Orders page or email support@shopworld.com.";
    }
    return `I checked order ${result.orderReference}, currently marked ${result.status}. ShopWorld does not currently store refund status, so I can't verify whether a refund was issued. For return assistance, contact support@shopworld.com with your order number and item details. Eligibility and next steps can vary; please wait for instructions before sending an item back.`;
  }

  if (toolName === "get_my_orders") {
    if (!result.orders.length) return "I couldn't find any orders on your account yet. If you need help, email support@shopworld.com.";
    const excludedReference = result.excludedOrderReference;
    const availableOrders = result.orders.filter((order) => order.orderReference !== excludedReference);
    if (!availableOrders.length) return "I couldn't find another recent order on your account. If you need help, email support@shopworld.com.";
    const orders = availableOrders.map((order) => (
      `${order.orderReference} — ${order.status}, placed ${formatDate(order.placedAt)}, total ${formatPrice(order.totalAmount)}`
    )).join("\n");
    const cancellationNote = cancellationRequested
      ? "\n\nShopWorld does not currently support order cancellation in the account. Please contact support@shopworld.com as soon as possible with the order reference."
      : "\n\nReply with the 8-character reference for the order you'd like me to check.";
    const refundNote = /\b(refund|return)\b/i.test(userMessage)
      ? " ShopWorld does not currently store refund status. For return assistance, contact support@shopworld.com with your order number and item details."
      : "";
    return `${excludedReference ? "Here are your other recent orders:" : "Here are your recent orders:"}\n${orders}${cancellationNote}${refundNote}`;
  }

  if (result.error === "invalid_order_reference") {
    return "That order reference doesn't look valid. Please use the 8-character reference shown on your Orders page, or contact support@shopworld.com.";
  }
  if (result.error === "ambiguous_order_reference") {
    return "I found more than one order with that short reference. Please contact support@shopworld.com with the order details shown in your account.";
  }
  if (result.error || !result.orderReference) {
    return "I couldn't find that order in your account. Please check the reference on your Orders page or email support@shopworld.com.";
  }

  if (cancellationRequested) {
    if (result.status === "cancelled") {
      return `Order ${result.orderReference} is recorded as cancelled. For help with any payment or refund questions, contact support@shopworld.com.`;
    }
    return `Order ${result.orderReference} is currently marked ${result.status}. ShopWorld does not currently support order cancellation in the account, and I can't confirm whether cancellation is still possible. Please contact support@shopworld.com as soon as possible.`;
  }

  if (toolName === "get_my_payment_status") {
    if (result.paymentMethod === "cod") {
      const collectionNote = result.status === "delivered"
        ? " The order is delivered, but this app does not record cash collection confirmation."
        : result.status === "cancelled"
          ? " No cash collection confirmation is recorded."
          : " Payment is due on delivery; this app does not record cash collection confirmation.";
      return `Payment for order ${result.orderReference} is ${result.paymentStatus || "pending"} because it is Cash on Delivery.${collectionNote}`;
    }
    return `The payment for order ${result.orderReference} was ${result.paymentStatus}${result.paymentMode && result.paymentMode !== "unknown" ? ` (${result.paymentMode} mode)` : ""}. ShopWorld does not store later payment-status updates. If this doesn't match what you see, email support@shopworld.com.`;
  }

  const friendlyStatus = String(result.status).replace(/_/g, " ");
  if (/\bcourier\b|\bwho is delivering\b/i.test(userMessage)) {
    return result.courierName
      ? `Order ${result.orderReference} is currently ${friendlyStatus}. The courier recorded for it is ${result.courierName}.`
      : `Order ${result.orderReference} is currently ${friendlyStatus}, but no courier has been recorded yet.`;
  }
  if (/\btracking number\b/i.test(userMessage)) {
    return result.trackingNumber
      ? `The tracking number recorded for order ${result.orderReference} is ${result.trackingNumber}.`
      : `No tracking number has been recorded for order ${result.orderReference} yet.`;
  }
  if (/\bestimated delivery|delivery estimate|when will it arrive|delivery date\b/i.test(userMessage)) {
    return result.estimatedDeliveryDate
      ? `The estimated delivery date recorded for order ${result.orderReference} is ${formatDate(result.estimatedDeliveryDate)}.`
      : `There is no estimated delivery date recorded for order ${result.orderReference} yet.`;
  }
  if (/\bwhen was .*delivered\b|\bdelivery date\b/i.test(userMessage)) {
    const deliveredEntry = result.statusHistory?.filter((entry) => entry.status === "delivered").slice(-1)[0];
    return deliveredEntry
      ? `Order ${result.orderReference} was marked delivered on ${formatDateTime(deliveredEntry.updatedAt)}.`
      : `Order ${result.orderReference} has not been marked delivered. Its current status is ${friendlyStatus}.`;
  }
  if (/\blatest(?: order)? update\b/i.test(userMessage) && result.statusHistory?.length) {
    const update = result.statusHistory[result.statusHistory.length - 1];
    return `The latest update for order ${result.orderReference} is: ${update.message} (${formatDateTime(update.updatedAt)}).`;
  }
  if (/\bpayment\b/i.test(userMessage)) {
    return `Payment for order ${result.orderReference} is ${result.paymentStatus || "pending"}${result.paymentMethod === "cod" ? " (Cash on Delivery; payment is due on delivery)" : ""}.`;
  }

  if (/\b(total amount|amount|how much)\b/i.test(userMessage)) {
    return `The total for order ${result.orderReference} is ${formatPrice(result.totalAmount)}. Its current status is ${result.status}.`;
  }

  const deliveryDetails = [
    result.courierName ? `Courier: ${result.courierName}.` : "",
    result.trackingNumber ? `Tracking number: ${result.trackingNumber}.` : "",
    result.estimatedDeliveryDate ? `Estimated delivery: ${formatDate(result.estimatedDeliveryDate)}.` : "",
  ].filter(Boolean).join(" ");
  return `Order ${result.orderReference} is currently ${friendlyStatus} (placed ${formatDate(result.placedAt)}).${deliveryDetails ? ` ${deliveryDetails}` : ""}${result.paymentMethod === "cod" && result.paymentStatus === "pending" ? " Cash on Delivery payment is still pending collection." : ""}`;
};

const parseToolArguments = (value) => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "{}") : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const getModelOutputText = (interaction) => {
  if (typeof interaction.output_text === "string") return interaction.output_text.trim();
  const outputs = (interaction.steps || [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content || [])
    .filter((content) => content.type === "text" && typeof content.text === "string")
    .map((content) => content.text);
  return outputs.join("").trim();
};

const createChatHandler = ({
  getService = getGeminiService,
  toolsFactory = createChatbotTools,
} = {}) => async (req, res) => {
  const userId = req.user?._id;
  if (!userId) return res.status(401).json({message: "Sign in to use ShopWorld support."});

  const messages = normalizeMessages(req.body?.messages);
  if (!messages) {
    return res.status(400).json({message: "Send a valid chat message and try again."});
  }

  const activeOrder = inferOrderContext(messages, req.body?.context);
  const tools = toolsFactory({userId});
  const latestMessage = messages[messages.length - 1].content;
  const knownReply = knownSupportReply(latestMessage);
  const respond = (reply, context = activeOrder) => res.json({
    reply,
    context: {
      activeOrderReference: context.activeOrderReference,
      activeOrderId: context.activeOrderId,
    },
  });
  if (knownReply) return respond(knownReply);

  if (isUnresolvedAmbiguousFollowUp(latestMessage) && !hasProductConversation(messages)) {
    const clarification = activeOrder.activeOrderReference
      ? `What would you like to know about order #${activeOrder.activeOrderReference.replace(/^#/, "").toUpperCase()}?`
      : "What would you like me to clarify? You can ask about an order, a payment, a refund, or a ShopWorld product.";
    return respond(clarification);
  }

  const requiredTool = requiredToolFor(latestMessage, activeOrder);
  if (requiredTool && PRIVATE_TOOL_NAMES.has(requiredTool)) {
    try {
      const currentReference = extractOrderReference(latestMessage);
      const orderId = currentReference || activeOrder.activeOrderId || activeOrder.activeOrderReference;
      const args = requiredTool === "get_my_orders"
        ? {}
        : {orderId};
      const result = await tools.execute(requiredTool, args);
      if (requiredTool === "get_my_orders" && /\b(?:my )?(?:other|another) order\b/i.test(latestMessage)) {
        result.excludedOrderReference = activeOrder.activeOrderReference
          ? `#${activeOrder.activeOrderReference.replace(/^#/, "").toUpperCase()}`
          : "";
      }

      const nextContext = result.orderReference && !result.error
        ? {
          activeOrderReference: result.orderReference.replace(/^#/, "").toUpperCase(),
          activeOrderId: result.orderId || (
            activeOrder.activeOrderReference.replace(/^#/, "").toUpperCase()
              === result.orderReference.replace(/^#/, "").toUpperCase()
              ? activeOrder.activeOrderId
              : ""
          ),
        }
        : activeOrder;
      return respond(formatPrivateToolReply(requiredTool, result, latestMessage), nextContext);
    } catch (error) {
      console.error("ShopWorld private support lookup failed:", error.name || "UnknownError");
      return res.status(503).json({message: "I couldn't retrieve that account information just now. Please try again or email support@shopworld.com."});
    }
  }

  if (requiredTool === "get_product_information") {
    try {
      const result = await tools.execute(requiredTool, {productId: extractProductId(latestMessage)});
      return respond(formatProductReply(result));
    } catch (error) {
      console.error("ShopWorld product support lookup failed:", error.name || "UnknownError");
      return res.status(503).json({message: "I couldn't retrieve that product information just now. Please try again or email support@shopworld.com."});
    }
  }

  const service = getService();
  if (!service) {
    return res.status(503).json({message: "ShopWorld AI support is not configured yet. Please email support@shopworld.com."});
  }

  const safeTools = tools.definitions.filter((tool) => PUBLIC_TOOL_NAMES.has(tool.name));
  const safeMessage = createGeminiInput(messages);
  const history = [{
    type: "user_input",
    content: [{type: "text", text: safeMessage}],
  }];
  let toolCallCount = 0;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const interaction = await service.createInteraction({
        input: history,
        system_instruction: SYSTEM_PROMPT,
        tools: safeTools,
        generation_config: {max_output_tokens: 500},
      });

      const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
      const functionCalls = steps.filter((step) => step.type === "function_call");
      if (!functionCalls.length) {
        const reply = getModelOutputText(interaction);
        if (!reply) throw new Error("Empty assistant response");
        return respond(reply);
      }

      history.push(...steps);
      if (toolCallCount + functionCalls.length > MAX_TOOL_CALLS) {
        return res.status(502).json({message: "I couldn't complete that lookup just now. Please try again or email support@shopworld.com."});
      }

      for (const functionCall of functionCalls) {
        if (typeof functionCall.id !== "string" || !functionCall.id
          || typeof functionCall.name !== "string") {
          throw new Error("Gemini returned an invalid function call.");
        }

        const result = PUBLIC_TOOL_NAMES.has(functionCall.name)
          ? await tools.execute(functionCall.name, parseToolArguments(functionCall.arguments))
          : {error: "unsupported_tool"};
        toolCallCount += 1;
        history.push({
          type: "function_result",
          name: functionCall.name,
          call_id: functionCall.id,
          is_error: Boolean(result?.error),
          result: [{type: "text", text: JSON.stringify(result)}],
        });
      }
    }
    return res.status(502).json({message: "I couldn't complete that lookup just now. Please try again or email support@shopworld.com."});
  } catch (error) {
    console.error("ShopWorld Gemini chatbot request failed:", error.code || error.status || error.name || "UnknownError");
    const statusCode = error.code === "GEMINI_MODEL_UNAVAILABLE" ? 503 : 502;
    return res.status(statusCode).json({message: "ShopWorld support is temporarily unavailable. Please try again or email support@shopworld.com."});
  }
};

const chat = createChatHandler();

module.exports = {
  chat,
  createChatHandler,
  normalizeMessages,
  requiredToolFor,
  sanitizeForAI,
  knownSupportReply,
  parseToolArguments,
  normalizeOrderContext,
  inferOrderContext,
  createGeminiInput,
};
