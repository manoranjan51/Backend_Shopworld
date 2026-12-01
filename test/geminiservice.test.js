const test = require("node:test");
const assert = require("node:assert/strict");
const {GeminiService, DEFAULT_MODEL} = require("../services/geminiservice");

const makePager = (models) => ({
  async *[Symbol.asyncIterator]() {
    yield* models;
  },
});

test("Gemini service selects a supported model listed for the API key and disables storage", async () => {
  let request;
  const client = {
    models: {list: async () => makePager([
      {name: "models/unavailable-preview", supportedActions: ["generateContent"]},
      {name: `models/${DEFAULT_MODEL}`, supportedActions: ["generateContent"]},
    ])},
    interactions: {
      create: async (parameters, options) => {
        request = {parameters, options};
        return {output_text: "Gemini response"};
      },
    },
  };
  const service = new GeminiService({client});

  const result = await service.createInteraction({input: "Hello"});

  assert.equal(result.output_text, "Gemini response");
  assert.equal(request.parameters.model, DEFAULT_MODEL);
  assert.equal(request.parameters.store, false);
  assert.equal(request.options.timeout, 20000);
});

test("Gemini service honors an explicitly configured model only when available", async () => {
  const client = {
    models: {list: async () => makePager([
      {name: "models/gemini-3.8-flash", supportedActions: ["generateContent"]},
    ])},
    interactions: {create: async () => ({output_text: "ok"})},
  };
  const service = new GeminiService({client, configuredModel: "gemini-3.8-flash"});

  assert.equal(await service.resolveModel(), "gemini-3.8-flash");
});

test("Gemini service rejects a configured model unavailable to the API key", async () => {
  const client = {
    models: {list: async () => makePager([])},
    interactions: {create: async () => ({})},
  };
  const service = new GeminiService({client, configuredModel: "gemini-not-available"});

  await assert.rejects(service.resolveModel(), {code: "GEMINI_MODEL_UNAVAILABLE"});
});
