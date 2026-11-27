const config = require("./model-config");

function providerError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

async function requestJson(url, options = {}, timeoutMs = 10_000) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw providerError("Ollama took too long to respond. Try again after the model finishes loading.", 504);
    }
    throw providerError("Can't reach Ollama. Start Ollama locally and try again.", 503);
  }

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw providerError("Ollama returned an unreadable response.", 502);
  }
  if (!response.ok) {
    if (response.status === 404) {
      throw providerError(`Ollama model "${config.ollamaModel}" is not installed. Run: ollama pull ${config.ollamaModel}`, 503);
    }
    throw providerError(data.error || `Ollama request failed with status ${response.status}.`, 502);
  }
  return data;
}

async function getStatus() {
  try {
    const data = await requestJson(`${config.ollamaUrl}/api/tags`, {}, 2500);
    const models = Array.isArray(data.models) ? data.models : [];
    const installed = models.some((entry) => entry.name === config.ollamaModel || entry.model === config.ollamaModel);
    return {
      provider: "Ollama",
      model: config.ollamaModel,
      ready: installed,
      message: installed
        ? `Local text model ready: ${config.ollamaModel}`
        : `Model not downloaded. Run: ollama pull ${config.ollamaModel}`,
    };
  } catch (error) {
    return {
      provider: "Ollama",
      model: config.ollamaModel,
      ready: false,
      message: error.message,
    };
  }
}

async function search(prompt, products) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) throw providerError("Tell SmartCart what you are looking for.", 400);
  if (cleanPrompt.length > 500) throw providerError("Keep your shopping request under 500 characters.", 400);

  const catalog = products.map(({ id, name, detail, price, category }) => ({ id, name, detail, price, category }));
  const result = await requestJson(`${config.ollamaUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.ollamaModel,
      stream: false,
      format: "json",
      options: { temperature: 0.1, num_predict: 256 },
      messages: [
        {
          role: "system",
          content: "You are SmartCart, a concise grocery shopping assistant. Select products only from the provided catalogue. Never invent product IDs, prices, products, or stock. Follow the customer's budget; when a budget is given, keep the sum of recommended product prices within it. Return only a JSON object with exactly two fields: answer (a short friendly sentence) and productIds (an array containing zero to four valid product IDs). Example: {\"answer\":\"Greek yogurt and eggs are breakfast picks under your budget.\",\"productIds\":[\"p3\",\"p8\"]}. If nothing fits, use an empty productIds array.",
        },
        {
          role: "user",
          content: `Customer request: ${cleanPrompt}\nAvailable catalogue: ${JSON.stringify(catalog)}`,
        },
      ],
    }),
  }, 90_000);

  const responseText = result.message?.content;
  if (typeof responseText !== "string") {
    throw providerError("Ollama returned no assistant message.", 502);
  }

  let parsed;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    throw providerError("Ollama returned a response that was not valid JSON. Try asking in a different way.", 502);
  }
  if (typeof parsed.answer !== "string" || !Array.isArray(parsed.productIds)) {
    throw providerError("Ollama returned an unexpected response format.", 502);
  }

  const validIds = new Set(products.map((product) => product.id));
  const selectedIds = [...new Set(parsed.productIds.filter((id) => typeof id === "string" && validIds.has(id)))].slice(0, 4);
  const selectedProducts = products.filter((product) => selectedIds.includes(product.id));
  return {
    answer: parsed.answer.slice(0, 700),
    products: selectedProducts,
    mode: "ollama",
    model: config.ollamaModel,
  };
}

module.exports = { getStatus, search };
