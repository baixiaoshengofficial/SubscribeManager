const logger = require("../utils/logger");

async function migrateSubscriptionColumns(db) {
  // Add new columns if they don't exist (for existing databases)
  try {
    await db.exec(`ALTER TABLE subscriptions ADD COLUMN subconvert_url TEXT`);
  } catch {
    // Column already exists
  }

  // Migration: rename subconvert_api to subconvert_url (for existing databases)
  try {
    // Check if old column exists
    const columns = await db.all(`PRAGMA table_info(subscriptions)`);
    const hasOldColumn = columns.some(col => col.name === 'subconvert_api');
    const hasNewColumn = columns.some(col => col.name === 'subconvert_url');

    if (hasOldColumn && hasNewColumn) {
      // Migrate data from old column to new column
      await db.exec(`UPDATE subscriptions SET subconvert_url = subconvert_api WHERE subconvert_url IS NULL AND subconvert_api IS NOT NULL`);
    }
  } catch (error) {
    logger.warn('Subscription column migration failed', { message: error.message });
  }

  try {
    await db.exec(`ALTER TABLE subscriptions ADD COLUMN custom_template TEXT`);
  } catch {
    // Column already exists
  }

  try {
    await db.exec(`ALTER TABLE subscriptions ADD COLUMN use_default_template BOOLEAN DEFAULT 0`);
  } catch {
    // Column already exists
  }

  try {
    await db.exec(`ALTER TABLE nodes ADD COLUMN source_name TEXT`);
  } catch {
    // Column already exists
  }

  try {
    await db.exec(`ALTER TABLE nodes ADD COLUMN source_url TEXT`);
  } catch {
    // Column already exists
  }

  const nodeColumns = await db.all('PRAGMA table_info(nodes)');
  if (!nodeColumns.some(column => column.name === 'group_id')) {
    await db.exec('ALTER TABLE nodes ADD COLUMN group_id INTEGER');
  }
  for (const [column, definition] of Object.entries({
    created_at: 'TEXT',
    source_id: 'INTEGER',
    upstream_link: 'TEXT',
    source_missing: 'INTEGER NOT NULL DEFAULT 0',
    source_excluded: 'INTEGER NOT NULL DEFAULT 0'
  })) {
    if (!nodeColumns.some(entry => entry.name === column)) {
      await db.exec(`ALTER TABLE nodes ADD COLUMN ${column} ${definition}`);
    }
  }
}

async function migrateWorkspaceData(db) {
  if (await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'seeded_rule_sets'")) {
    // Keep previously deleted rule sets from being seeded again after the upgrade.
    await db.exec("INSERT OR IGNORE INTO seeded_library_resources (kind, id) SELECT 'ruleset', id FROM seeded_rule_sets");
  }
  const workspaceColumns = await db.all('PRAGMA table_info(subscription_workspaces)');
  await db.exec(`
    CREATE TABLE IF NOT EXISTS node_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      import_url TEXT,
      legacy_key TEXT,
      group_id INTEGER,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT,
      UNIQUE(subscription_id, import_url),
      UNIQUE(subscription_id, legacy_key)
    );
    CREATE INDEX IF NOT EXISTS nodes_source ON nodes(source_id);
    CREATE TRIGGER IF NOT EXISTS subscription_node_sources_cleanup AFTER DELETE ON subscriptions
    BEGIN
      DELETE FROM node_sources WHERE subscription_id = OLD.id;
    END;
    INSERT OR IGNORE INTO node_sources (subscription_id, name, legacy_key, group_id)
      SELECT n.subscription_id, COALESCE(MAX(NULLIF(n.source_name, '')), '已导入的订阅'),
        COALESCE(NULLIF(n.source_url, ''), n.source_name),
        CASE WHEN COUNT(DISTINCT n.group_id) = 1 THEN MIN(n.group_id) END
      FROM nodes n JOIN subscriptions s ON s.id = n.subscription_id
      WHERE n.source_id IS NULL AND COALESCE(NULLIF(n.source_url, ''), NULLIF(n.source_name, '')) IS NOT NULL
      GROUP BY n.subscription_id, COALESCE(NULLIF(n.source_url, ''), n.source_name);
    UPDATE nodes SET source_id = (
      SELECT id FROM node_sources s WHERE s.subscription_id = nodes.subscription_id
        AND s.legacy_key = COALESCE(NULLIF(nodes.source_url, ''), nodes.source_name)
    ), upstream_link = original_link
    WHERE source_id IS NULL AND COALESCE(NULLIF(source_url, ''), NULLIF(source_name, '')) IS NOT NULL;
  `);
  if (workspaceColumns.some(column => column.name === 'draft')) {
    await db.exec('ALTER TABLE subscription_workspaces RENAME COLUMN draft TO settings');
  }
  const importColumns = await db.all('PRAGMA table_info(template_imports)');
  if (!importColumns.some(column => column.name === 'committed_hash')) {
    await db.exec('ALTER TABLE template_imports ADD COLUMN committed_hash TEXT');
  }
  const agentColumns = await db.all('PRAGMA table_info(node_speed_testers)');
  if (!agentColumns.some(column => column.name === 'agent_version')) {
    await db.exec('ALTER TABLE node_speed_testers ADD COLUMN agent_version TEXT');
  }
  // Keep large template snapshots separate from the rows read during node edits.
  await db.exec(`
    BEGIN;
    INSERT OR IGNORE INTO subscription_publications (subscription_id, number, at, signature, snapshot, content)
      SELECT w.subscription_id, json_extract(p.value, '$.number'), json_extract(p.value, '$.at'),
        json_extract(p.value, '$.signature'), json_extract(p.value, '$.snapshot'), json_extract(p.value, '$.content')
      FROM subscription_workspaces w, json_each(w.publications) p;
    UPDATE subscription_workspaces SET publications = '[]' WHERE publications != '[]';
    COMMIT;
  `);
}

async function migrateNodeSpeedResults(db) {
  await db.exec("BEGIN IMMEDIATE");
  try {
    const columns = await db.all("PRAGMA table_info(node_speed_results)");
    const legacy = columns.length && !columns.some(column => column.name === "method");
    if (legacy) {
      await db.exec(`
        DROP TRIGGER IF EXISTS node_speed_results_cleanup;
        ALTER TABLE node_speed_results RENAME TO legacy_node_speed_results;
      `);
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS node_speed_results (
        tester_id TEXT NOT NULL,
        node_id INTEGER NOT NULL,
        method TEXT NOT NULL DEFAULT 'proxy',
        endpoint_key TEXT NOT NULL,
        status TEXT NOT NULL,
        ms REAL,
        bytes_per_second INTEGER,
        checked_at TEXT NOT NULL,
        PRIMARY KEY (tester_id, node_id, method)
      );
    `);
    if (legacy) {
      await db.exec(`
        INSERT INTO node_speed_results (tester_id, node_id, endpoint_key, status, ms, checked_at)
          SELECT tester_id, node_id, endpoint_key, status, ms, checked_at FROM legacy_node_speed_results;
        DROP TABLE legacy_node_speed_results;
      `);
    }
    await db.exec(`
      CREATE INDEX IF NOT EXISTS node_speed_results_by_node ON node_speed_results(node_id);
      CREATE TRIGGER IF NOT EXISTS node_speed_results_cleanup AFTER DELETE ON nodes
      BEGIN
        DELETE FROM node_speed_results WHERE node_id = OLD.id;
      END;
      COMMIT;
    `);
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

module.exports = { migrateSubscriptionColumns, migrateWorkspaceData, migrateNodeSpeedResults };
