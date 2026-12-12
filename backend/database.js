const sqlite3 = require('sqlite3').verbose();
const { open } = require('sqlite');
const config = require('./config');
const fs = require('node:fs');
const path = require('node:path');
const logger = require('./utils/logger');

const { createBaseTables, createFeatureTables, createOutputCache } = require('./storage/schema');
const { migrateSubscriptionColumns, migrateWorkspaceData, migrateNodeSpeedResults } = require('./storage/migrations');

let db;

async function initializeDatabase() {
  // Ensure the database directory exists
  const dbDir = path.dirname(config.databasePath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
    logger.info('Created database directory', { path: dbDir });
  }

  db = await open({
    filename: config.databasePath,
    driver: sqlite3.Database
  });

  await createBaseTables(db);
  await migrateSubscriptionColumns(db);
  await createFeatureTables(db);
  await migrateWorkspaceData(db);
  await createOutputCache(db);
  await migrateNodeSpeedResults(db);
  return db;
}

function getDB() {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}

module.exports = { initializeDatabase, getDB };
