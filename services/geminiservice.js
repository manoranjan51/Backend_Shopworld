const {GoogleGenAI} = require("@google/genai");

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MODEL_PREFERENCE = [
  DEFAULT_MODEL,
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
];
const REQUEST_TIMEOUT_MS = 20000;

const normalizeModelName = (name) => String(name || "").replace(/^models\//, "");

class GeminiService {
  constructor({client, configuredModel = ""}) {
    this.client = client;
    this.configuredModel = normalizeModelName(configuredModel);
    this.modelPromise = null;
  }

  async resolveModel() {
    if (!this.modelPromise) {
      this.modelPromise = this.findAvailableModel().catch((error) => {
        this.modelPromise = null;
        throw error;
      });
    }
    return this.modelPromise;
  }

  async findAvailableModel() {
    const models = await this.client.models.list();
    const availableModels = new Set();
    for await (const model of models) {
      const name = normalizeModelName(model.name);
      const actions = model.supportedActions;
      if (name && (!Array.isArray(actions) || actions.length === 0 || actions.includes("generateContent"))) {
        availableModels.add(name);
      }
    }

    if (this.configuredModel) {
      if (!availableModels.has(this.configuredModel)) {
        const error = new Error("The configured Gemini model is not available for this API key.");
        error.code = "GEMINI_MODEL_UNAVAILABLE";
        throw error;
      }
      return this.configuredModel;
    }

    const model = MODEL_PREFERENCE.find((candidate) => availableModels.has(candidate));
    if (!model) {
      const error = new Error("No supported Gemini Flash model is available for this API key.");
      error.code = "GEMINI_MODEL_UNAVAILABLE";
      throw error;
    }
    return model;
  }

  async createInteraction(params) {
    const model = await this.resolveModel();
    return this.client.interactions.create({
      ...params,
      model,
      store: false,
    }, {timeout: REQUEST_TIMEOUT_MS, maxRetries: 1});
  }
}

let cachedService;
let cachedApiKey = "";
let cachedConfiguredModel = "";

const getGeminiService = () => {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || "";
  if (!apiKey) return null;

  const configuredModel = process.env.GEMINI_MODEL?.trim() || "";
  if (!cachedService || cachedApiKey !== apiKey || cachedConfiguredModel !== configuredModel) {
    cachedService = new GeminiService({
      client: new GoogleGenAI({apiKey}),
      configuredModel,
    });
    cachedApiKey = apiKey;
    cachedConfiguredModel = configuredModel;
  }
  return cachedService;
};

module.exports = {
  DEFAULT_MODEL,
  GeminiService,
  getGeminiService,
  normalizeModelName,
};
