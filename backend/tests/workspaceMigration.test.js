const fs = require("node:fs");
const sqlite3 = require("sqlite3");
const { open } = require("sqlite");
jest.mock("../config", () => ({
  databasePath: require("node:path").join(
    require("node:os").tmpdir(),
    `sm-workspace-migration-${process.pid}.db`,
  ),
}));
const config = require("../config");
const { initializeDatabase, getDB } = require("../database");

test("upgrades an existing subscription without losing nodes, source metadata or default identity on restart", async () => {
  fs.rmSync(config.databasePath, { force: true });
  const legacy = await open({
    filename: config.databasePath,
    driver: sqlite3.Database,
  });
  await legacy.exec(`
    CREATE TABLE subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, path TEXT UNIQUE NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE nodes (id INTEGER PRIMARY KEY AUTOINCREMENT, subscription_id INTEGER NOT NULL, name TEXT NOT NULL, original_link TEXT NOT NULL, type TEXT, source_name TEXT, source_url TEXT, node_order INTEGER DEFAULT 0, enabled BOOLEAN DEFAULT 1);
    INSERT INTO subscriptions (id, name, path) VALUES (7, '已有订阅', 'existing-sub');
    INSERT INTO nodes (id, subscription_id, name, original_link, source_name, source_url) VALUES (42, 7, '已有节点', 'ss://original', '已有来源', 'https://source.example/sub');
  `);
  await legacy.exec(
    "CREATE TABLE subscription_workspaces (subscription_id INTEGER PRIMARY KEY, draft TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, publications TEXT NOT NULL DEFAULT '[]')",
  );
  await legacy.run(
    "INSERT INTO subscription_workspaces (subscription_id, draft, publications) VALUES (?, ?, ?)",
    [
      7,
      JSON.stringify({ chains: [], rules: "", dns: true }),
      JSON.stringify([
        {
          number: 4,
          at: "2026-10-24T00:00:00Z",
          signature: "previous-signature",
          snapshot: { source: "previous" },
          content: "previous published config",
        },
      ]),
    ],
  );
  await legacy.close();
  try {
    await initializeDatabase();
    expect(
      (
        await getDB().all(
          "SELECT * FROM subscription_publications WHERE subscription_id = 7",
        )
      ).length,
    ).toBe(1);
    expect(
      await getDB().get(
        "SELECT number, signature, content FROM subscription_publications WHERE subscription_id = 7",
      ),
    ).toEqual({
      number: 4,
      signature: "previous-signature",
      content: "previous published config",
    });
    expect(
      await getDB().get(
        "SELECT signature, content, input_revision FROM subscription_outputs WHERE subscription_id = 7",
      ),
    ).toEqual({
      signature: "previous-signature",
      content: "previous published config",
      input_revision: -1,
    });
    const migrated = await getDB().get(
      "SELECT settings, revision FROM subscription_workspaces WHERE subscription_id = 7",
    );
    expect(JSON.parse(migrated.settings)).toEqual({
      chains: [],
      rules: "",
      dns: true,
    });
    expect(migrated.revision).toBe(0);
    const first = await getDB().get(
      "SELECT * FROM node_groups WHERE subscription_id = 7",
    );
    expect(first).toMatchObject({ name: "默认分组", is_default: 1 });
    expect(
      await getDB().get(
        "SELECT id, name, original_link, source_name, source_url, group_id, created_at FROM nodes WHERE id = 42",
      ),
    ).toEqual({
      id: 42,
      name: "已有节点",
      original_link: "ss://original",
      source_name: "已有来源",
      source_url: "https://source.example/sub",
      group_id: first.id,
      created_at: null,
    });
    const source = await getDB().get("SELECT * FROM node_sources WHERE subscription_id = 7");
    expect(source).toMatchObject({ name: "已有来源", import_url: null, group_id: first.id });
    expect(await getDB().get("SELECT source_id, upstream_link FROM nodes WHERE id = 42")).toEqual({
      source_id: source.id,
      upstream_link: "ss://original",
    });
    await getDB().run("UPDATE node_groups SET name = ? WHERE id = ?", [
      "我的默认组",
      first.id,
    ]);
    await getDB().close();
    await initializeDatabase();
    expect(await getDB().all("SELECT id FROM node_sources WHERE subscription_id = 7")).toEqual([{ id: source.id }]);
    expect(
      await getDB().all(
        "SELECT id, name, is_default FROM node_groups WHERE subscription_id = 7",
      ),
    ).toEqual([{ id: first.id, name: "我的默认组", is_default: 1 }]);
  } finally {
    await getDB().close();
    fs.rmSync(config.databasePath, { force: true });
  }
});
