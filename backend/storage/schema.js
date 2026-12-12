async function createBaseTables(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      path TEXT UNIQUE NOT NULL,
      subconvert_url TEXT,
      custom_template TEXT,
      use_default_template BOOLEAN DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      original_link TEXT NOT NULL,
      type TEXT,
      source_name TEXT,
      source_url TEXT,
      node_order INTEGER DEFAULT 0,
      enabled BOOLEAN DEFAULT 1,
      created_at TEXT,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
}

async function createFeatureTables(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS node_speed_testers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      agent_version TEXT
    );
    CREATE TABLE IF NOT EXISTS local_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      body TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_rule_sets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      body TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seeded_library_resources (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      PRIMARY KEY (kind, id)
    );
    CREATE TABLE IF NOT EXISTS archived_rule_sets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      revision INTEGER NOT NULL,
      body TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      replacement_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS template_imports (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      input TEXT NOT NULL,
      result TEXT,
      progress TEXT,
      error TEXT,
      template_id TEXT,
      committed_hash TEXT,
      updated_at TEXT NOT NULL
    );
    UPDATE template_imports SET status = 'interrupted', error = '服务已重启，可以重试导入' WHERE status IN ('queued', 'running');
    CREATE TABLE IF NOT EXISTS resource_updates (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      status TEXT NOT NULL,
      result TEXT,
      error TEXT,
      updated_at TEXT NOT NULL
    );
    UPDATE resource_updates SET status = 'failed', error = '服务已重启，原有规则未变，请重新更新' WHERE status = 'running';
    CREATE TABLE IF NOT EXISTS node_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_default_group
      ON node_groups(subscription_id) WHERE is_default = 1;
    CREATE INDEX IF NOT EXISTS nodes_subscription_group ON nodes(subscription_id, group_id, node_order);
    CREATE TABLE IF NOT EXISTS subscription_workspaces (
      subscription_id INTEGER PRIMARY KEY,
      settings TEXT NOT NULL DEFAULT '{"chains":[],"rules":"","dns":true}',
      revision INTEGER NOT NULL DEFAULT 0,
      publications TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS subscription_publications (
      subscription_id INTEGER NOT NULL,
      number INTEGER NOT NULL,
      at TEXT NOT NULL,
      signature TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      content TEXT NOT NULL,
      PRIMARY KEY (subscription_id, number)
    );
    CREATE TRIGGER IF NOT EXISTS subscription_publications_cleanup AFTER DELETE ON subscriptions
    BEGIN
      DELETE FROM subscription_publications WHERE subscription_id = OLD.id;
    END;
    INSERT INTO node_groups (subscription_id, name, is_default)
      SELECT id, '默认分组', 1 FROM subscriptions s
      WHERE NOT EXISTS (SELECT 1 FROM node_groups g WHERE g.subscription_id = s.id AND g.is_default = 1);
    UPDATE nodes SET group_id = (SELECT id FROM node_groups g WHERE g.subscription_id = nodes.subscription_id AND g.is_default = 1)
      WHERE group_id IS NULL OR NOT EXISTS (SELECT 1 FROM node_groups g WHERE g.id = nodes.group_id AND g.subscription_id = nodes.subscription_id);
    CREATE TRIGGER IF NOT EXISTS subscription_default_group AFTER INSERT ON subscriptions
    BEGIN
      INSERT INTO node_groups (subscription_id, name, is_default) VALUES (NEW.id, '默认分组', 1);
    END;
    CREATE TRIGGER IF NOT EXISTS node_default_group AFTER INSERT ON nodes WHEN NEW.group_id IS NULL
    BEGIN
      UPDATE nodes SET group_id = (SELECT id FROM node_groups WHERE subscription_id = NEW.subscription_id AND is_default = 1) WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS subscription_workspace_cleanup AFTER DELETE ON subscriptions
    BEGIN
      DELETE FROM node_groups WHERE subscription_id = OLD.id;
      DELETE FROM subscription_workspaces WHERE subscription_id = OLD.id;
    END;
  `);
}

async function createOutputCache(db) {
  // One automatically refreshed result per subscription. Keep the last working
  // result when an incomplete edit cannot be compiled; no publication step.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS configuration_revision (
      id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO configuration_revision VALUES (1, 0);
    CREATE TABLE IF NOT EXISTS subscription_outputs (
      subscription_id INTEGER PRIMARY KEY,
      signature TEXT,
      attempted_signature TEXT,
      content TEXT,
      updated_at TEXT,
      input_revision INTEGER NOT NULL DEFAULT -1,
      error TEXT,
      source_signature TEXT
    );
    INSERT OR IGNORE INTO subscription_outputs (subscription_id, signature, content, updated_at)
      SELECT p.subscription_id, p.signature, p.content, p.at FROM subscription_publications p
      WHERE p.number = (SELECT MAX(number) FROM subscription_publications WHERE subscription_id = p.subscription_id);
    CREATE TRIGGER IF NOT EXISTS subscription_outputs_cleanup AFTER DELETE ON subscriptions
    BEGIN
      DELETE FROM subscription_outputs WHERE subscription_id = OLD.id;
    END;
  `);
  const outputColumns = await db.all('PRAGMA table_info(subscription_outputs)');
  if (!outputColumns.some(column => column.name === 'source_signature')) {
    await db.exec('ALTER TABLE subscription_outputs ADD COLUMN source_signature TEXT');
  }
  // Invalidate centrally, including edits through older APIs, shared resources
  // and nodes referenced from another subscription. Output cache writes do not
  // invalidate inputs. Unchanged downloads only read the cached result.
  for (const table of ['subscriptions', 'nodes', 'node_groups', 'subscription_workspaces', 'local_templates', 'local_rule_sets']) {
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      await db.exec(`CREATE TRIGGER IF NOT EXISTS configuration_changed_${table}_${operation}
        AFTER ${operation} ON ${table} BEGIN
          UPDATE configuration_revision SET value = value + 1 WHERE id = 1;
        END;`);
    }
  }
}

module.exports = { createBaseTables, createFeatureTables, createOutputCache };
