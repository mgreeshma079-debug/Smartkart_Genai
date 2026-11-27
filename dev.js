const { spawn } = require("node:child_process");

const port = Number(process.env.PORT) || 3000;
const url = `http://localhost:${port}`;
let server;
let stopping = false;
let ready = false;
let startupTimer;

async function isSmartCartRunning() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const [catalogResponse, sessionResponse] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/api/catalog`, { signal: controller.signal }),
      fetch(`http://127.0.0.1:${port}/api/auth/me`, { signal: controller.signal }),
    ]);
    if (!catalogResponse.ok || !sessionResponse.ok) return false;
    const [catalog, session] = await Promise.all([catalogResponse.json(), sessionResponse.json()]);
    return Array.isArray(catalog.products) && Object.hasOwn(session, "user");
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function stopServer() {
  if (stopping) return;
  stopping = true;
  clearTimeout(startupTimer);
  if (server && server.exitCode === null) server.kill();
}

function openEdge() {
  if (process.platform === "win32") {
    spawn("cmd.exe", ["/d", "/c", "start", "", `microsoft-edge:${url}`], {
      stdio: "ignore",
      windowsHide: true,
    }).on("error", (error) => {
      console.error(`Couldn't open Microsoft Edge: ${error.message}`);
      console.log(`Open ${url} in Edge manually.`);
    });
    return;
  }

  const command = process.platform === "darwin" ? "open" : "microsoft-edge";
  const args = process.platform === "darwin" ? ["-a", "Microsoft Edge", url] : [url];
  const browser = spawn(command, args, { stdio: "ignore", detached: true });
  browser.on("error", (error) => {
    console.error(`Couldn't open Microsoft Edge: ${error.message}`);
    console.log(`Open ${url} in Edge manually.`);
  });
  browser.unref();
}

function startServer() {
  server = spawn(process.execPath, ["--watch", "server.js"], {
    stdio: ["inherit", "pipe", "pipe"],
    env: process.env,
  });

  server.on("error", (error) => {
    console.error("Could not start SmartCart:", error.message);
    process.exitCode = 1;
  });

  server.on("exit", (code) => {
    clearTimeout(startupTimer);
    if (!stopping) process.exitCode = code || 0;
  });

  server.stdout.on("data", (chunk) => {
    const output = chunk.toString();
    process.stdout.write(output);
    if (!ready && output.includes("Could not initialize database:")) {
      console.error("Check the database error above, then run npm run dev again.");
      stopServer();
      process.exitCode = 1;
      return;
    }
    if (!ready && output.includes("SmartCart AI is running at")) {
      ready = true;
      clearTimeout(startupTimer);
      console.log(`SmartCart is ready at ${url}. Opening Microsoft Edge…`);
      openEdge();
    }
  });

  server.stderr.on("data", (chunk) => {
    const output = chunk.toString();
    process.stderr.write(output);
    if (!ready && output.includes("Could not initialize database:")) {
      console.error("Check the database error above, then run npm run dev again.");
      stopServer();
      process.exitCode = 1;
      return;
    }
    if (!ready && output.includes("EADDRINUSE")) {
      console.error(`Port ${port} is already in use by another application. Stop it or set PORT to an available port.`);
      stopServer();
      process.exitCode = 1;
    }
  });

  startupTimer = setTimeout(() => {
    if (ready || stopping) return;
    console.error(`SmartCart didn't become ready. Check the server output above. You can try ${url} manually.`);
    stopServer();
    process.exitCode = 1;
  }, 15_000);
}

async function start() {
  if (await isSmartCartRunning()) {
    console.log(`SmartCart is already running at ${url}. Opening Microsoft Edge…`);
    openEdge();
    return;
  }
  startServer();
}

process.on("SIGINT", stopServer);
process.on("SIGTERM", stopServer);
start().catch((error) => {
  console.error("Could not start SmartCart:", error.message);
  process.exitCode = 1;
});
