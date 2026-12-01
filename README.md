# ShopWorld backend

## Run the backend

1. Copy `.env.example` to `.env` and set the existing MongoDB, JWT, payment, and other service credentials you use.
2. Create a Gemini Developer API key in Google AI Studio and set `GEMINI_API_KEY` in `backend/.env`. Keep this secret on the backend; do not add it to the frontend environment.
3. Optionally set `GEMINI_MODEL` to a model available to your API key. If omitted, the backend lists models available to that key and selects a supported Gemini Flash model, preferring `gemini-3.5-flash-lite`.
4. Use Node.js 22 or newer, then run `npm install` and `npm run dev` from the backend folder.

## Customer support chatbot

The authenticated endpoint is `POST /api/chatbot`. Send the same Bearer JWT used by the rest of the app and a bounded message history:

```json
{
  "messages": [
    {"role": "user", "content": "Where is my order?"}
  ]
}
```

In Postman, set `Authorization` to `Bearer <customer JWT>`, set `Content-Type` to `application/json`, and use the request body above. The assistant can list the customer's recent orders, look up an order by the 8-character reference shown on the Orders page or its full MongoDB ID, retrieve current tracking fields/history and payment status, search products, and retrieve product details. Order queries always include the authenticated customer's ID.

General responses and public product lookup use the Google Gen AI SDK and Gemini's Interactions API. Function calling is stateless (`store: false`): the backend executes Gemini's product function calls, returns only public product data, and continues the interaction to generate the final response. Private order, payment, and refund results are handled locally and are not sent to Gemini. Browser conversation history and active-order context remain in the current page session and are not saved to MongoDB.

The application does not implement cancellation outcomes or refund status tracking. The assistant reports those limitations and uses the return guidance shown in the account page.

## Order tracking

The existing `Order` collection now also stores the delivery status, optional courier and tracking number, optional estimated delivery date, status history, payment method/status, and the time a Razorpay payment was verified. Existing orders continue to work; legacy payment status is derived from the verified payment ID, and their displayed history is a limited snapshot rather than a reconstructed event log.

Authenticated customers can retrieve an owned order's latest tracking data with `GET /api/orders/:id/tracking`. The endpoint uses the JWT customer's ID and returns 404 for orders outside their account.

Admins can update tracking with `PUT /api/orders/:id/status`:

```json
{
  "status": "shipped",
  "courierName": "Courier name",
  "trackingNumber": "carrier reference",
  "estimatedDeliveryDate": "2026-12-01",
  "message": "Your order is on its way."
}
```

Order statuses progress from `pending` to `processing`, `shipped`, `out_for_delivery`, and `delivered`; pending and processing orders may instead be cancelled. Invalid transitions are rejected. Payment status is separate and is not accepted by this endpoint. Razorpay orders are marked paid only after the backend's existing verification/capture flow succeeds. Cash on Delivery orders may be placed with `paymentMethod: "cod"` and remain payment-pending; there is not yet a COD cash-collection confirmation workflow, so do not mark them paid manually.

There is no Socket.IO server in the current app. The customer order page retrieves tracking over the authenticated API and offers a refresh action; no real-time notification dependency was added.

Run backend tests with `npm test`.
