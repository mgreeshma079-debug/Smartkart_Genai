const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");
const { EventEmitter } = require("node:events");
const database = require("./services/database");
const authService = require("./services/auth");
const catalogService = require("./services/catalog");
const cartService = require("./services/cart");
const orderService = require("./services/orders");
const paymentService = require("./services/payments");
const notificationService = require("./services/notifications");
const aiService = require("./services/ollama");
const imageGeneratorService = require("./services/aihorde");

const port = Number(process.env.PORT) || 3000;
const publicDir = path.join(__dirname, "public");
const events = new EventEmitter();

events.on("order.created", async (order) => {
  try {
    await new Promise((resolve) => setTimeout(resolve, 450));
    const payment = await paymentService.authorize(order);
    const updatedOrder = await orderService.setPaymentStatus(order.id, payment.status);
    if (!updatedOrder) throw new Error(`Could not update payment status for ${order.id}`);
    events.emit("payment.completed", { order: updatedOrder, payment });
  } catch (error) {
    try {
      await orderService.setPaymentStatus(order.id, "failed");
    } catch (statusError) {
      console.error(`Could not record failed payment for ${order.id}:`, statusError.message);
    }
    console.error("Payment processing failed:", error.message);
  }
});

events.on("payment.completed", ({ order, payment }) => {
  notificationService.sendOrderUpdate(order, payment).catch((error) => {
    console.error(`Could not save order notification for ${order.id}:`, error.message);
  });
});

function sendJson(response, status, data) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(data));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    let tooLarge = false;
    request.on("data", (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > 1_000_000) {
        tooLarge = true;
        reject(Object.assign(new Error("Request body is too large"), { statusCode: 413 }));
      }
    });
    request.on("end", () => {
      if (tooLarge) return;
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON"), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });
}

async function handleApi(request, response, url) {
  const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(request.method);
  if (isMutation && request.headers.origin) {
    try {
      if (new URL(request.headers.origin).host !== request.headers.host) {
        return sendJson(response, 403, { error: "Cross-origin requests are not allowed" });
      }
    } catch {
      return sendJson(response, 403, { error: "Invalid request origin" });
    }
  }

  if (url.pathname === "/api/auth/me" && request.method === "GET") {
    return sendJson(response, 200, { user: await authService.getCustomer(request) });
  }
  if (url.pathname === "/api/auth/register" && request.method === "POST") {
    const user = await authService.register(await readJson(request), response);
    return sendJson(response, 201, { user });
  }
  if (url.pathname === "/api/auth/login" && request.method === "POST") {
    const user = await authService.login(await readJson(request), response);
    return sendJson(response, 200, { user });
  }
  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    await authService.logout(request, response);
    return sendJson(response, 200, { ok: true });
  }
  if (url.pathname === "/api/catalog" && request.method === "GET") {
    return sendJson(response, 200, { products: catalogService.list() });
  }
  if (url.pathname === "/api/ai/status" && request.method === "GET") {
    const [text, image] = await Promise.all([aiService.getStatus(), imageGeneratorService.getStatus()]);
    return sendJson(response, 200, { text, image });
  }
  if (url.pathname === "/api/ai/search" && request.method === "POST") {
    const { prompt = "" } = await readJson(request);
    return sendJson(response, 200, await aiService.search(prompt, catalogService.list()));
  }
  if (url.pathname === "/api/ai/images" && request.method === "POST") {
    const { prompt = "" } = await readJson(request);
    return sendJson(response, 200, await imageGeneratorService.createArtwork(prompt));
  }

  const customer = await authService.getCustomer(request);
  if (!customer) return sendJson(response, 401, { error: "Please sign in to continue" });

  if (url.pathname === "/api/cart" && request.method === "GET") {
    return sendJson(response, 200, await cartService.getCart(customer.id, catalogService.list()));
  }
  if (url.pathname === "/api/cart/items" && request.method === "POST") {
    const { productId, quantity = 1 } = await readJson(request);
    const result = await cartService.addItem(customer.id, productId, quantity, catalogService.list());
    if (result.error) return sendJson(response, result.status, { error: result.error });
    return sendJson(response, 200, await cartService.getCart(customer.id, catalogService.list()));
  }
  if (url.pathname.startsWith("/api/cart/items/") && request.method === "DELETE") {
    await cartService.removeItem(customer.id, decodeURIComponent(url.pathname.split("/").pop()));
    return sendJson(response, 200, await cartService.getCart(customer.id, catalogService.list()));
  }
  if (url.pathname === "/api/orders" && request.method === "GET") {
    return sendJson(response, 200, { orders: await orderService.list(customer.id) });
  }
  if (url.pathname === "/api/orders" && request.method === "POST") {
    const cart = await cartService.getCart(customer.id, catalogService.list());
    if (!cart.items.length) return sendJson(response, 400, { error: "Your cart is empty" });
    const order = await orderService.create(customer.id, cart);
    events.emit("order.created", order);
    return sendJson(response, 202, { order });
  }
  if (url.pathname.startsWith("/api/orders/") && request.method === "GET") {
    const order = await orderService.getById(decodeURIComponent(url.pathname.split("/").pop()), customer.id);
    if (!order) return sendJson(response, 404, { error: "Order not found" });
    return sendJson(response, 200, { order });
  }
  if (url.pathname === "/api/notifications" && request.method === "GET") {
    return sendJson(response, 200, { notifications: await notificationService.list(customer.id) });
  }
  return sendJson(response, 404, { error: "API route not found" });
}

function serveStatic(request, response, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.resolve(publicDir, `.${requestedPath}`);
  if (!filePath.startsWith(publicDir + path.sep) && filePath !== path.join(publicDir, "index.html")) {
    response.writeHead(403);
    return response.end("Forbidden");
  }
  fs.readFile(filePath, (error, contents) => {
    if (error) {
      response.writeHead(404);
      return response.end("Not found");
    }
    const extension = path.extname(filePath);
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
    response.writeHead(200, { "Content-Type": types[extension] || "application/octet-stream" });
    response.end(contents);
  });
}

async function start() {
  await database.initialize();
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    try {
      if (url.pathname.startsWith("/api/")) {
        await handleApi(request, response, url);
      } else {
        serveStatic(request, response, url);
      }
    } catch (error) {
      if (!error.statusCode || error.statusCode >= 500) console.error("Request failed:", error.message);
      if (!response.headersSent) {
        sendJson(response, error.statusCode || 500, {
          error: error.statusCode ? error.message : "Something went wrong. Please try again.",
        });
      }
    }
  });

  server.on("error", (error) => {
    console.error("Could not start SmartCart:", error.message);
    process.exitCode = 1;
  });
  server.listen(port, () => {
    console.log(`SmartCart AI is running at http://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error("Could not initialize database:", error.message);
  process.exitCode = 1;
});
