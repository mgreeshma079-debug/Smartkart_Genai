function normalizeBaseUrl(value, fallback) {
  const parsed = new URL(value || fallback);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Model service URL must use HTTP or HTTPS");
  }
  return parsed.toString().replace(/\/+$/, "");
}

module.exports = {
  ollamaUrl: normalizeBaseUrl(process.env.OLLAMA_URL, "http://127.0.0.1:11434"),
  ollamaModel: process.env.OLLAMA_MODEL || "llama3.2:latest",
  aiHordeUrl: normalizeBaseUrl(process.env.AI_HORDE_URL, "https://aihorde.net/api/v2"),
};
