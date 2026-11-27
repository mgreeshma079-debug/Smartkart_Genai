const { randomInt } = require("node:crypto");
const config = require("./model-config");

const ANONYMOUS_API_KEY = "0000000000";
const CLIENT_AGENT = "SmartCartAI:1.0.0";
const MAX_WAIT_MS = 6 * 60 * 1000;
const MAX_IMAGE_BASE64_LENGTH = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

function providerError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

async function requestJson(path, options = {}, timeoutMs = 10_000) {
  let response;
  try {
    response = await fetch(`${config.aiHordeUrl}${path}`, {
      ...options,
      headers: {
        apikey: ANONYMOUS_API_KEY,
        "Client-Agent": CLIENT_AGENT,
        ...options.headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw providerError("AI Horde took too long to respond. Check your internet connection and try again.", 504);
    }
    throw providerError("Can't reach AI Horde. Check your internet connection and try again.", 503);
  }

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw providerError("AI Horde returned an unreadable response.", 502);
  }
  if (!response.ok) {
    const detail = data.message || data.error || `status ${response.status}`;
    if (response.status === 429) {
      throw providerError(`AI Horde is rate-limiting free requests. Wait a little and try again. ${detail}`, 429);
    }
    throw providerError(`AI Horde request failed: ${detail}`, response.status === 400 ? 400 : 502);
  }
  return data;
}

async function getStatus() {
  try {
    const models = await requestJson("/status/models?type=image&min_count=1", {}, 5_000);
    const availableModels = Array.isArray(models) ? models.filter((model) => Number(model.count) > 0) : [];
    return {
      provider: "AI Horde",
      model: "Photorealistic Stable Diffusion workers",
      ready: availableModels.length > 0,
      message: availableModels.length
        ? `AI Horde is reachable (${availableModels.length} image models have workers). Free generation may queue.`
        : "AI Horde is reachable, but no image workers are currently available.",
    };
  } catch (error) {
    return {
      provider: "AI Horde",
      model: "Photorealistic Stable Diffusion workers",
      ready: false,
      message: error.message,
    };
  }
}

function createPrompt(userPrompt) {
  const seed = randomInt(0, 2_147_483_647);
  return {
    positive: `Photorealistic real-world grocery product photography, professional commercial food photo, natural soft studio daylight, realistic edible textures, appetizing and true-to-life colors, clean simple background, single clear subject, detailed high-resolution photograph. Subject and scene: ${userPrompt}. No text, lettering, label, logo, watermark, illustration or drawing.`,
    negative: "cartoon, illustration, painting, drawing, 3d render, CGI, text, letters, logo, watermark, blurry, low quality, distorted, duplicate objects",
    seed,
  };
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function downloadImage(urlValue) {
  let url;
  try {
    url = new URL(urlValue);
  } catch {
    throw providerError("AI Horde returned an invalid image URL.", 502);
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".r2.cloudflarestorage.com")) {
    throw providerError("AI Horde returned an image from an unsupported host.", 502);
  }

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw providerError("Downloading the AI Horde image timed out. Try again.", 504);
    }
    throw providerError("Could not download the generated image from AI Horde.", 502);
  }
  if (!response.ok || !response.body) {
    throw providerError(`Could not download the generated image from AI Horde (status ${response.status}).`, 502);
  }
  const contentType = response.headers.get("content-type")?.split(";")[0].trim();
  const mimeType = ["image/webp", "image/png", "image/jpeg"].includes(contentType) ? contentType : "image/webp";
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.length;
      if (totalBytes > MAX_IMAGE_BYTES) {
        await reader.cancel();
        throw providerError("Generated image is larger than the 15 MB download limit.", 502);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return {
    imageBase64: Buffer.concat(chunks).toString("base64"),
    mimeType,
  };
}

async function createArtwork(prompt) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) throw providerError("Write a product or campaign idea first.", 400);
  if (cleanPrompt.length > 500) throw providerError("Keep the image prompt under 500 characters.", 400);

  const promptParts = createPrompt(cleanPrompt);
  const queued = await requestJson("/generate/async", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: `${promptParts.positive} ### ${promptParts.negative}`,
      params: {
        width: 512,
        height: 512,
        steps: 25,
        n: 1,
        cfg_scale: 7,
        sampler_name: "k_euler_a",
        seed: String(promptParts.seed),
      },
      nsfw: false,
      censor_nsfw: true,
      trusted_workers: true,
      models: ["stable_diffusion"],
      shared: false,
      r2: false,
    }),
  }, 20_000);

  if (typeof queued.id !== "string" || !queued.id) {
    throw providerError(queued.message || "AI Horde did not return a generation ID.", 502);
  }

  const deadline = Date.now() + MAX_WAIT_MS;
  while (Date.now() < deadline) {
    await delay(3_000);
    const progress = await requestJson(`/generate/check/${encodeURIComponent(queued.id)}`, {}, 10_000);
    if (progress.faulted) {
      throw providerError("AI Horde could not find a worker for this image. Try again later.", 503);
    }
    if (!progress.done) continue;

    const result = await requestJson(`/generate/status/${encodeURIComponent(queued.id)}`, {}, 20_000);
    const generation = result.generations?.[0];
    if (!generation || typeof generation.img !== "string") {
      throw providerError("AI Horde completed the request but returned no image.", 502);
    }
    if (generation.censored) {
      throw providerError("AI Horde's safety filter blocked this image. Try a different prompt.", 422);
    }
    if (/^https?:\/\//i.test(generation.img)) {
      const downloadedImage = await downloadImage(generation.img);
      return {
        ...downloadedImage,
        filename: `smartcart-product-photo.${downloadedImage.mimeType === "image/png" ? "png" : downloadedImage.mimeType === "image/jpeg" ? "jpg" : "webp"}`,
        mode: "ai-horde",
        model: generation.model || result.model || "Stable Diffusion",
      };
    }
    const imageBase64 = generation.img.replace(/^data:image\/webp;base64,/, "");
    if (!imageBase64 || imageBase64.length > MAX_IMAGE_BASE64_LENGTH) {
      throw providerError("AI Horde returned an empty or oversized image.", 502);
    }

    return {
      imageBase64,
      mimeType: "image/webp",
      filename: "smartcart-product-photo.webp",
      mode: "ai-horde",
      model: generation.model || result.model || "Stable Diffusion",
    };
  }

  throw providerError("The free AI Horde queue is taking longer than 6 minutes. Try again later.", 504);
}

module.exports = { createArtwork, getStatus };
