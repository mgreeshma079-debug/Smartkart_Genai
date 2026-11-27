const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const dataDirectory = path.join(__dirname, "..", "data");
const databasePath = process.env.SMARTCART_DB_PATH || path.join(dataDirectory, "smartcart.sqlite");
let connection;
let transactionTail = Promise.resolve();
let activeTransaction;

function openDatabase() {
  if (connection) return connection;
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  connection = new DatabaseSync(databasePath);
  connection.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  return connection;
}

function prepareSql(text) {
  return text.replace(/\$(\d+)/g, "?$1");
}

function runQuery(text, values) {
  const sql = prepareSql(text);
  const statement = openDatabase().prepare(sql);
  const returnsRows = /^\s*(SELECT|PRAGMA)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
  if (returnsRows) {
    const rows = statement.all(...values).map((row) => ({ ...row }));
    return { rows, rowCount: rows.length };
  }
  const result = statement.run(...values);
  return { rows: [], rowCount: Number(result.changes) };
}

const client = {
  query(text, values = []) {
    return runQuery(text, values);
  },
  exec(text) {
    openDatabase().exec(text);
  },
};

async function initialize() {
  openDatabase().exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const migrationDirectory = path.join(__dirname, "..", "migrations");
  const files = fs.readdirSync(migrationDirectory)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();

  for (const file of files) {
    const version = Number(file.match(/^(\d+)/)[1]);
    const applied = runQuery("SELECT 1 FROM schema_migrations WHERE version = $1", [version]);
    if (applied.rowCount) continue;

    const sql = fs.readFileSync(path.join(migrationDirectory, file), "utf8");
    await transaction(async (transactionClient) => {
      transactionClient.exec(sql);
      transactionClient.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
    });
    console.log(`Applied database migration ${file}`);
  }
}

async function query(text, values = []) {
  if (activeTransaction) await activeTransaction;
  return runQuery(text, values);
}

async function transaction(callback) {
  let release;
  const previous = transactionTail;
  transactionTail = new Promise((resolve) => {
    release = resolve;
  });
  await previous;

  let finish;
  activeTransaction = new Promise((resolve) => {
    finish = resolve;
  });
  try {
    openDatabase().exec("BEGIN IMMEDIATE");
    const result = await callback(client);
    openDatabase().exec("COMMIT");
    return result;
  } catch (error) {
    openDatabase().exec("ROLLBACK");
    throw error;
  } finally {
    activeTransaction = null;
    finish();
    release();
  }
}

module.exports = { initialize, query, transaction };
