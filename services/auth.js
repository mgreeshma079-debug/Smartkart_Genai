const { promisify } = require("node:util");
const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual, createHash } = require("node:crypto");
const database = require("./database");

const scrypt = promisify(scryptCallback);
const SESSION_COOKIE = "smartcart_session";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const SCRYPT_COST = 32_768;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const DERIVED_KEY_LENGTH = 64;

function authError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function normalizeEmail(value) {
  if (typeof value !== "string") throw authError("Enter a valid email address.", 400);
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw authError("Enter a valid email address.", 400);
  }
  return email;
}

async function createPasswordHash(password) {
  const salt = randomBytes(16);
  const derivedKey = await scrypt(password, salt, DERIVED_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_COST}$${SCRYPT_BLOCK_SIZE}$${SCRYPT_PARALLELIZATION}$${salt.toString("hex")}$${derivedKey.toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
  const [algorithm, cost, blockSize, parallelization, saltHex, keyHex] = storedHash.split("$");
  if (algorithm !== "scrypt" || Number(cost) !== SCRYPT_COST || Number(blockSize) !== SCRYPT_BLOCK_SIZE || Number(parallelization) !== SCRYPT_PARALLELIZATION) {
    return false;
  }
  const expected = Buffer.from(keyHex, "hex");
  if (expected.length !== DERIVED_KEY_LENGTH) return false;
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(expected, actual);
}

function sessionHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function sessionCookie(token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

function setSessionCookie(response, token) {
  response.setHeader("Set-Cookie", sessionCookie(token, SESSION_SECONDS));
}

function clearSessionCookie(response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

function getSessionToken(request) {
  const cookies = request.headers.cookie || "";
  const item = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  if (!item) return null;
  const token = item.slice(SESSION_COOKIE.length + 1);
  return /^[A-Za-z0-9_-]{40,60}$/.test(token) ? token : null;
}

async function createSession(client, customerId, response) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await client.query(
    "INSERT INTO customer_sessions (token_hash, customer_id, expires_at) VALUES ($1, $2, $3)",
    [sessionHash(token), customerId, expiresAt],
  );
  setSessionCookie(response, token);
}

async function register({ name, email, password }, response) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) {
    throw authError("Name is required and must be 80 characters or fewer.", 400);
  }
  if (typeof password !== "string" || password.length < 12 || password.length > 128) {
    throw authError("Password must be between 12 and 128 characters.", 400);
  }

  const normalizedEmail = normalizeEmail(email);
  const hashedPassword = await createPasswordHash(password);
  const customerId = randomUUID();

  try {
    const customer = await database.transaction(async (client) => {
      const result = await client.query(
        "INSERT INTO customers (id, email, display_name, password_hash) VALUES ($1, $2, $3, $4) RETURNING id, email, display_name",
        [customerId, normalizedEmail, name.trim(), hashedPassword],
      );
      await createSession(client, customerId, response);
      return result.rows[0];
    });
    return publicCustomer(customer);
  } catch (error) {
    if (error.errcode === 2067) throw authError("An account with that email already exists. Try signing in.", 409);
    throw error;
  }
}

async function login({ email, password }, response) {
  const normalizedEmail = normalizeEmail(email);
  if (typeof password !== "string" || !password || password.length > 128) {
    throw authError("Email or password is incorrect.", 401);
  }
  const result = await database.query(
    "SELECT id, email, display_name, password_hash FROM customers WHERE lower(email) = $1",
    [normalizedEmail],
  );
  const customer = result.rows[0];
  if (!customer || !(await verifyPassword(password, customer.password_hash))) {
    throw authError("Email or password is incorrect.", 401);
  }

  await database.transaction((client) => createSession(client, customer.id, response));
  return publicCustomer(customer);
}

function publicCustomer(customer) {
  return { id: customer.id, email: customer.email, name: customer.display_name };
}

async function getCustomer(request) {
  const token = getSessionToken(request);
  if (!token) return null;
  const result = await database.query(
    `SELECT c.id, c.email, c.display_name
     FROM customer_sessions s
     JOIN customers c ON c.id = s.customer_id
     WHERE s.token_hash = $1 AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [sessionHash(token)],
  );
  return result.rows[0] ? publicCustomer(result.rows[0]) : null;
}

async function logout(request, response) {
  const token = getSessionToken(request);
  if (token) await database.query("DELETE FROM customer_sessions WHERE token_hash = $1", [sessionHash(token)]);
  clearSessionCookie(response);
}

module.exports = { getCustomer, login, logout, register };
