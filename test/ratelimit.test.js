const test = require("node:test");
const assert = require("node:assert/strict");
const createRateLimiter = require("../middleware/ratelimit");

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

test("rate limiter rejects requests after the configured limit", () => {
  const limit = createRateLimiter({limit: 2, windowMs: 60_000, message: "Too many requests."});
  const request = {ip: "test-client"};
  const next = () => {};

  assert.equal(limit(request, makeResponse(), next), undefined);
  assert.equal(limit(request, makeResponse(), next), undefined);
  const blocked = makeResponse();
  limit(request, blocked, next);

  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.body.message, "Too many requests.");
});
