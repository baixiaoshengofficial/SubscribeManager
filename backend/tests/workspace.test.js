const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const request = require("supertest");
const express = require("express");
jest.mock("../config", () => ({ databasePath: ":memory:" }));
const { initializeDatabase, getDB } = require("../database");
const {
  dbRun,
  dbQuery,
  withTransaction,
  NodeRepository,
} = require("../utils/database/operations");
const service = require("../services/workspaceService");
const app = express();
app.use(express.json());
app.use("/subscriptions", require("../routes/workspaceRoutes"));
app.use((err, _req, res, _next) =>
  res.status(err.statusCode || 500).json({ message: err.message }),
);
let subId;
const link = (name, server = "node.example.com") =>
  `ss://${Buffer.from("aes-128-gcm:password").toString("base64")}@${server}:443#${encodeURIComponent(name)}`;

beforeAll(async () => {
  await initializeDatabase();
});
afterAll(async () => {
  await getDB().close();
});
beforeEach(async () => {
  await dbRun("DELETE FROM nodes");
  await dbRun("DELETE FROM subscriptions");
  subId = (
    await dbRun("INSERT INTO subscriptions (name, path) VALUES (?, ?)", [
      "测试订阅",
      "workspace-test",
    ])
  ).lastID;
});
async function add(name, server = "node.example.com") {
  return (
    await NodeRepository.create({
      subscriptionId: subId,
      name,
      originalLink: link(name, server),
      type: "ss",
    })
  ).lastID;
}

test("subscription list keeps stable identities when same-name subscriptions change their addresses", async () => {
  const { getSubscriptions } = require("../services/subscriptionService");
  await add("本订阅节点");
  const otherId = (await dbRun("INSERT INTO subscriptions (name, path) VALUES (?, ?)", ["测试订阅", "workspace-other"])).lastID;
  const before = await service.readWorkspace("workspace-test");
  expect(await getSubscriptions()).toEqual([
    expect.objectContaining({ id: subId, path: "workspace-test", name: "测试订阅", nodeCount: 1 }),
    expect.objectContaining({ id: otherId, path: "workspace-other", name: "测试订阅", nodeCount: 0 }),
  ]);
  await service.saveSettings("workspace-test", { revision: before.revision, settings: before.settings, address: "workspace-renamed" });
  expect(await getSubscriptions()).toEqual([
    expect.objectContaining({ id: subId, path: "workspace-renamed", nodeCount: 1 }),
    expect.objectContaining({ id: otherId, path: "workspace-other", nodeCount: 0 }),
  ]);
});

test("ordinary subscription preferences and routing save atomically with the workspace revision", async () => {
  await add("自动保存节点");
  const before = await service.readWorkspace("workspace-test");
  const result = await request(app).put("/subscriptions/workspace-test/workspace").send({
    revision: before.revision,
    settings: { ...before.settings, rules: "DOMAIN-SUFFIX,autosave.example,DIRECT" },
    preferences: { name: " 新名称 ", subconvert_url: "https://converter.example", custom_template: "https://rules.example/template.ini", use_default_template: true },
  }).expect(200);
  expect(result.body.data.subscription).toMatchObject({ name: "新名称", path: "workspace-test", subconvert_url: "https://converter.example", use_default_template: 1 });
  expect(await service.currentContent("workspace-test")).toContain("DOMAIN-SUFFIX,autosave.example,DIRECT");
  await request(app).put("/subscriptions/workspace-test/workspace").send({
    revision: before.revision,
    settings: before.settings,
    preferences: { name: "过期修改", subconvert_url: null, custom_template: null, use_default_template: false },
  }).expect(409);
  expect((await service.readWorkspace("workspace-test")).subscription.name).toBe("新名称");
});

test("editing an address atomically moves every output while preserving nodes, rules and conversion settings", async () => {
  const id = await add("保留节点");
  const before = await service.readWorkspace("workspace-test");
  const saved = await service.saveSettings("workspace-test", {
    revision: before.revision,
    address: "changed-address",
    preferences: { name: "同步改名", subconvert_url: "https://converter.example", custom_template: null, use_default_template: false },
    settings: { ...before.settings, rules: "DOMAIN-SUFFIX,preserved.example,DIRECT" },
  });
  expect(saved.subscription).toMatchObject({ id: subId, name: "同步改名", path: "changed-address", subconvert_url: "https://converter.example" });
  expect(saved.nodes[0].id).toBe(id);
  expect(await service.currentContent("changed-address")).toContain("preserved.example");
  await expect(service.readWorkspace("workspace-test")).rejects.toMatchObject({ statusCode: 404 });
});

test("current saves patch the name without validating or rewriting hidden legacy options", async () => {
  await add("保留节点");
  await dbRun("UPDATE subscriptions SET subconvert_url = ?, custom_template = ?, use_default_template = ? WHERE id = ?", ["previous non-URL value", "  legacy template content  ", 1, subId]);
  const before = await service.readWorkspace("workspace-test");
  const saved = await service.saveSettings("workspace-test", {
    revision: before.revision,
    settings: { ...before.settings, rules: "DOMAIN-SUFFIX,current.example,DIRECT" },
    preferences: { name: "当前名称" },
  });
  expect(saved.subscription).toMatchObject({ name: "当前名称", subconvert_url: before.subscription.subconvert_url, custom_template: before.subscription.custom_template, use_default_template: 1 });
  expect(await service.currentContent("workspace-test")).toContain("current.example");
});

test("export checks run the real renderer without returning configuration credentials", async () => {
  const endpoint = "/subscriptions/workspace-test/workspace/output/";
  await request(app).post(endpoint + "universal").send({ checkOnly: true }).expect(400);
  await add("可用节点");
  const check = await request(app).post(endpoint + "mihomo").send({ checkOnly: true }).expect(200);
  expect(check.body.data).toEqual({ available: true, format: "mihomo" });
  const preview = await request(app).post(endpoint + "mihomo").send({}).expect(200);
  expect(preview.body.data.content).toContain("可用节点");
  const automatic = await request(app).post(endpoint + "auto").set("User-Agent", "v2rayNG/1.9").send({}).expect(200);
  expect(automatic.body.data.format).toBe("v2ray");
  expect(Buffer.from(automatic.body.data.content, "base64").toString()).toContain("ss://");
});

test("an occupied or stale address never partially saves another field", async () => {
  await dbRun("INSERT INTO subscriptions (name, path) VALUES (?, ?)", ["其他订阅", "occupied-address"]);
  const before = await service.readWorkspace("workspace-test");
  const input = { revision: before.revision, address: "occupied-address", settings: { ...before.settings, dns: false }, preferences: { name: "不应保存", subconvert_url: null, custom_template: null, use_default_template: false } };
  await expect(service.saveSettings("workspace-test", input)).rejects.toMatchObject({ statusCode: 409 });
  expect((await service.readWorkspace("workspace-test")).subscription.name).toBe(before.subscription.name);
  expect((await service.readWorkspace("workspace-test")).settings).toEqual(before.settings);
  await service.saveSettings("workspace-test", { revision: before.revision, settings: before.settings });
  await expect(service.saveSettings("workspace-test", { ...input, address: "free-address" })).rejects.toMatchObject({ statusCode: 409 });
  expect((await service.readWorkspace("workspace-test")).subscription.path).toBe("workspace-test");
});

test("a compiler update refreshes old generated names even without changing user settings", async () => {
  await add("保留的节点");
  const before = await service.readWorkspace("workspace-test");
  await dbRun("UPDATE subscription_outputs SET content = ?, signature = ?, attempted_signature = ? WHERE subscription_id = ?", ["old generated names", "old-input", "old-input", subId]);
  const result = await service.currentContent("workspace-test");
  expect(result).not.toBe("old generated names");
  expect(result).toContain("保留的节点");
  const after = await service.readWorkspace("workspace-test");
  expect(after.settings).toEqual(before.settings);
  expect(after.revision).toBe(before.revision);
  expect(after.output.current).toBe(true);
});

test.each([
  { name: "", subconvert_url: null, custom_template: null, use_default_template: false },
  { name: "New", subconvert_url: "javascript:alert(1)", custom_template: null, use_default_template: false },
  { name: "New", path: "renamed-path", subconvert_url: null, custom_template: null, use_default_template: false },
  { name: "New", use_default_template: "invalid" },
])("invalid preferences reject the entire save without changing routing or the address: %j", async (preferences) => {
  const before = await service.readWorkspace("workspace-test");
  await request(app).put("/subscriptions/workspace-test/workspace").send({
    revision: before.revision, settings: { ...before.settings, rules: "DOMAIN-SUFFIX,should-not-save.example,REJECT" }, preferences,
  }).expect(400);
  const after = await service.readWorkspace("workspace-test");
  expect(after.revision).toBe(before.revision);
  expect(after.settings).toEqual(before.settings);
  expect(after.subscription).toEqual(before.subscription);
});

test("new subscriptions and legacy inserts always receive exactly one default group", async () => {
  const id = await add("自动分组");
  const state = await service.readWorkspace("workspace-test");
  expect(state.groups).toHaveLength(1);
  expect(state.groups[0]).toMatchObject({ name: "默认分组", is_default: 1 });
  expect(state.nodes.find((n) => n.id === id).group_id).toBe(
    state.groups[0].id,
  );
});

test("switching the default does not move nodes, and a default or nonempty group cannot be deleted", async () => {
  const id = await add("原有节点");
  const created = await service.changeGroup("workspace-test", null, {
    name: "落地节点",
  });
  const group = created.groups[1];
  await service.changeGroup("workspace-test", group.id, { is_default: true });
  const nextId = await add("后来添加");
  const state = await service.readWorkspace("workspace-test");
  expect(state.nodes.find((n) => n.id === id).group_id).toBe(
    created.groups[0].id,
  );
  expect(state.nodes.find((n) => n.id === nextId).group_id).toBe(group.id);
  await expect(
    service.changeGroup("workspace-test", group.id, {}, true),
  ).rejects.toThrow("默认分组");
  await expect(
    service.changeGroup("workspace-test", created.groups[0].id, {}, true),
  ).rejects.toThrow("移走");
});

test("layout persists group ordering and cross-group movement and rejects stale or foreign IDs atomically", async () => {
  const first = await add("节点一");
  const second = await add("节点二");
  const state = await service.changeGroup("workspace-test", null, {
    name: "收藏",
  });
  const groups = state.groups.map((g) => g.id).reverse();
  const nodes = [
    { id: second, group_id: groups[0] },
    { id: first, group_id: groups[1] },
  ];
  const moved = await service.saveLayout("workspace-test", { groups, nodes });
  expect(moved.groups.map((g) => g.id)).toEqual(groups);
  expect(moved.nodes.map((n) => n.id)).toEqual([second, first]);
  expect(moved.nodes[0].group_id).toBe(groups[0]);
  await expect(
    service.saveLayout("workspace-test", {
      groups,
      nodes: [{ ...nodes[0], group_id: 999 }, nodes[1]],
    }),
  ).rejects.toThrow();
  await expect(
    service.saveLayout("workspace-test", {
      groups,
      nodes: [nodes[0], nodes[0]],
    }),
  ).rejects.toThrow();
  expect((await service.readWorkspace("workspace-test")).signature).toBe(
    moved.signature,
  );
});

test("sorting saves natural names or creation order inside the requested scope", async () => {
  const [z10, beta, z2, alpha] = await Promise.all(["Z10", "Beta", "z2", "Alpha"].map(name => add(name)));
  const state = await service.changeGroup("workspace-test", null, { name: "收藏" });
  const [first, second] = state.groups;
  expect(state.nodes[0].created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const source = (await dbRun("INSERT INTO node_sources (subscription_id, name) VALUES (?, ?)", [subId, "来源"])).lastID;
  await dbRun("UPDATE nodes SET group_id = ? WHERE id IN (?, ?)", [second.id, beta, alpha]);
  await dbRun("UPDATE nodes SET source_id = ? WHERE id IN (?, ?)", [source, z10, alpha]);
  await dbRun("UPDATE nodes SET created_at = NULL WHERE id IN (?, ?)", [z10, beta]);
  await dbRun("UPDATE nodes SET created_at = ? WHERE id = ?", ["2026-12-01T10:00:00.010Z", z2]);
  await dbRun("UPDATE nodes SET created_at = ? WHERE id = ?", ["2026-12-01T10:00:00.000Z", alpha]);
  const endpoint = "/subscriptions/workspace-test/workspace/node-order";
  async function sort(by, scope) {
    const response = await request(app).put(endpoint).send({ by, scope }).expect(200);
    return response.body.data.nodes.map(node => node.id);
  }
  expect(await sort("name-asc", "group")).toEqual([z2, alpha, z10, beta]);
  expect(await sort("name-desc", "source")).toEqual([z2, z10, alpha, beta]);
  expect(await sort("name-asc", "flat")).toEqual([alpha, beta, z2, z10]);
  expect(await sort("added-asc", "flat")).toEqual([z10, beta, alpha, z2]);
  expect(await sort("added-desc", "flat")).toEqual([z2, alpha, beta, z10]);
  await request(app).put(endpoint).send({ by: "provider", scope: "flat" }).expect(400);
  await request(app).put(endpoint).send({ by: "name-asc", scope: "visible" }).expect(400);
  const saved = await service.readWorkspace("workspace-test");
  expect(saved.nodes.map(node => [node.id, node.group_id, node.source_id])).toEqual([
    [z2, first.id, null], [alpha, second.id, source], [beta, second.id, null], [z10, first.id, source],
  ]);
  expect(saved.groups.map(group => group.id)).toEqual([first.id, second.id]);
  expect(yaml.load(await service.currentContent("workspace-test")).proxies.map(proxy => proxy.name)).toEqual(["z2", "Alpha", "Beta", "Z10"]);
});

test("chain sorting follows enabled chains and stage order and leaves other nodes in their relative order", async () => {
  const [other, front, last, mid, disabledOnly] = await Promise.all(
    ["备用", "前置", "落地", "备选落地", "停用链节点"].map(name => add(name)),
  );
  const state = await service.readWorkspace("workspace-test");
  await request(app).put("/subscriptions/workspace-test/workspace/node-order")
    .send({ by: "chain", scope: "flat" }).expect(400);
  const stage = (...nodeIds) => ({ nodeIds, strategy: "select" });
  await service.saveSettings("workspace-test", {
    revision: state.revision,
    settings: { ...state.settings, chains: [
      { id: "disabled", name: "已停用", enabled: false, stages: [stage(disabledOnly), stage(last)] },
      { id: "primary", name: "主链路", enabled: true, stages: [stage(last, front), stage(mid)] },
      { id: "secondary", name: "备用链路", enabled: true, stages: [stage(mid), stage(front)] },
    ] },
  });
  const sorted = await service.sortNodes("workspace-test", { by: "chain", scope: "flat" });
  expect(sorted.nodes.map(node => node.id)).toEqual([last, front, mid, other, disabledOnly]);
  expect(sorted.settings.chains[1].stages).toEqual([stage(last, front), stage(mid)]);
  expect((await service.readWorkspace("workspace-test")).signature).toBe(sorted.signature);
});

test("node API preselects default and validates explicit group membership on create and edit", async () => {
  const group = (
    await service.changeGroup("workspace-test", null, { name: "美国" })
  ).groups[1];
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes")
    .send({ content: link("节点甲"), group_id: group.id })
    .expect(200);
  const state = await service.readWorkspace("workspace-test");
  expect(state.nodes[0].group_id).toBe(group.id);
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes")
    .send({ content: link("节点乙"), group_id: 999 })
    .expect(400);
  await request(app)
    .put(`/subscriptions/workspace-test/workspace/nodes/${state.nodes[0].id}`)
    .send({ content: link("改名"), name: "改名", group_id: state.groups[0].id })
    .expect(200);
  const updated = (await service.readWorkspace("workspace-test")).nodes[0];
  expect(updated.group_id).toBe(state.groups[0].id);
  expect(updated.name).toBe("改名");
});

test("saved settings and direct node edits update subscriptions automatically, with revision conflicts rejected", async () => {
  await add("香港");
  const state = await service.readWorkspace("workspace-test");
  expect(state.output).toMatchObject({
    available: true,
    current: true,
    error: null,
  });
  const old = await service.currentContent("workspace-test");
  await dbRun("UPDATE nodes SET original_link = ? WHERE subscription_id = ?", [
    link("香港", "changed.example.com"),
    subId,
  ]);
  expect(await service.currentContent("workspace-test")).not.toBe(old);
  expect(await service.currentContent("workspace-test")).toContain(
    "changed.example.com",
  );
  const saved = await service.saveSettings("workspace-test", {
    revision: state.revision,
    settings: { ...state.settings, rules: "DOMAIN-SUFFIX,example.com,REJECT" },
  });
  expect(saved.output.current).toBe(true);
  expect(saved).not.toHaveProperty("draft");
  expect(saved).not.toHaveProperty("publications");
  expect(saved).not.toHaveProperty("dirty");
  expect(await service.currentContent("workspace-test")).toContain(
    "DOMAIN-SUFFIX,example.com,REJECT",
  );
  await expect(
    service.saveSettings("workspace-test", {
      revision: state.revision,
      settings: state.settings,
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await request(app)
    .post("/subscriptions/workspace-test/workspace/apply")
    .send({})
    .expect(404);
});

test("single-node endpoints reject pasted batches and decoded multiline names before saving", async () => {
  const state = await service.readWorkspace("workspace-test");
  const first = "ss://YWVzLTEyOC1nY206cGFzc3dvcmQ@example.com:443#First";
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes")
    .send({ content: first + "\n" + first.replace("First", "Second") })
    .expect(400);
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes")
    .send({ content: first.replace("First", "Invalid%0AName") })
    .expect(400);
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes")
    .send({ content: first, name: { value: "invalid" } })
    .expect(400);
  const after = await service.readWorkspace("workspace-test");
  expect(after.nodes).toEqual(state.nodes);
});

test("multiple routes allow many-to-many roles while excluding cycles in every concrete path", async () => {
  const a = await add('香港 "快"', "a.example.com");
  const b = await add("美国", "b.example.com");
  const c = await add("日本", "c.example.com");
  let state = await service.readWorkspace("workspace-test");
  const chains = [
    {
      id: "route-a",
      name: "香港到美国",
      enabled: true,
      stages: [
        { nodeIds: [a, b], strategy: "url-test" },
        { nodeIds: [b, c], strategy: "fallback" },
      ],
    },
    {
      id: "route-b",
      name: "反向组合",
      enabled: true,
      stages: [
        { nodeIds: [b, c], strategy: "select" },
        { nodeIds: [a, b], strategy: "select" },
      ],
    },
  ];
  state = await service.saveSettings("workspace-test", {
    revision: 0,
    settings: { chains, rules: "", dns: true },
  });
  const content = service.compileMihomo(state);
  const config = yaml.load(content);
  const names = [...config.proxies, ...config["proxy-groups"]].map(
    (p) => p.name,
  );
  expect(new Set(names).size).toBe(names.length);
  const byName = new Map(
    [...config.proxies, ...config["proxy-groups"]].map((p) => [p.name, p]),
  );
  let paths = 0;
  function walk(name, ids) {
    const item = byName.get(name);
    if (item.proxies) {
      for (const child of item.proxies) walk(child, ids);
      return;
    }
    const id = { "a.example.com": a, "b.example.com": b, "c.example.com": c }[item.server];
    expect(id).toBeDefined();
    expect(ids).not.toContain(id);
    if (item["dialer-proxy"]) walk(item["dialer-proxy"], [...ids, id]);
    else paths++;
  }
  for (const chain of chains) walk(chain.name, []);
  expect(paths).toBe(6);
  expect(config.proxies.every((p) => p.password === "password")).toBe(true);
  expect(config.dns).toBeUndefined();
  expect(byName.has("DNS 代理")).toBe(false);
  expect(config.tun).toBeUndefined();
  fs.writeFileSync(path.join(os.tmpdir(), "sm-workspace-mihomo.yaml"), content);
});

test("incomplete settings keep the last valid output and corrected settings recover automatically", async () => {
  const a = await add("节点");
  let state = await service.readWorkspace("workspace-test");
  const old = await service.currentContent("workspace-test");
  const settings = {
    chains: [
      {
        id: "bad",
        name: "回环",
        enabled: true,
        stages: [
          { nodeIds: [a], strategy: "select" },
          { nodeIds: [a], strategy: "select" },
        ],
      },
    ],
    rules: "",
    dns: true,
  };
  state = await service.saveSettings("workspace-test", {
    settings,
    revision: state.revision,
  });
  expect(state.output).toMatchObject({ available: true, current: false });
  expect(state.output.error).toContain("没有可用路径");
  await request(app).post("/subscriptions/workspace-test/workspace/preview").expect(400);
  expect(await service.currentContent("workspace-test")).toBe(old);
  state = await service.saveSettings("workspace-test", {
    settings: { chains: [], rules: "RULE-SET,remote,DIRECT", dns: true },
    revision: state.revision,
  });
  expect(state.output.error).toContain("暂不支持");
  expect(await service.currentContent("workspace-test")).toBe(old);
  state = await service.saveSettings("workspace-test", {
    revision: state.revision,
    settings: {
      chains: [],
      rules: "DOMAIN,recovered.example,REJECT",
      dns: true,
    },
  });
  expect(state.output.current).toBe(true);
  expect(await service.currentContent("workspace-test")).toContain(
    "recovered.example",
  );
});

test("unrelated writes wait for a rollback and concurrent transactions serialize", async () => {
  let entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const rollback = withTransaction(async (db) => {
    await db.run(
      "INSERT INTO subscriptions (name, path) VALUES ('rollback', 'rollback-test')",
    );
    entered();
    await new Promise((resolve) => setTimeout(resolve, 25));
    throw new Error("rollback");
  });
  const caught = rollback.catch((e) => e.message);
  await started;
  const write = dbRun(
    "INSERT INTO subscriptions (name, path) VALUES ('keep', 'keep-test')",
  );
  await Promise.all([
    caught,
    write,
    withTransaction((db) =>
      db.run(
        "INSERT INTO subscriptions (name, path) VALUES ('parallel', 'parallel-test')",
      ),
    ),
  ]);
  expect(
    await dbQuery(
      "SELECT path FROM subscriptions WHERE path IN ('rollback-test','keep-test','parallel-test') ORDER BY path",
    ),
  ).toEqual([{ path: "keep-test" }, { path: "parallel-test" }]);
});

test("batch operations validate all IDs and stop publishing disabled or deleted nodes", async () => {
  const first = await add("批量一"),
    second = await add("批量二");
  await service.readWorkspace("workspace-test");
  expect(await service.currentContent("workspace-test")).toContain("批量一");
  const response = await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes/batch")
    .send({ ids: [first, second], action: "disable" })
    .expect(200);
  expect(response.body.data.output.available).toBe(false);
  await expect(service.currentContent("workspace-test")).rejects.toMatchObject({ statusCode: 400 });
  expect(response.body.data.nodes.every((node) => node.enabled === 0)).toBe(
    true,
  );
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes/batch")
    .send({ ids: [first, 999999], action: "enable" })
    .expect(409);
  expect(
    (await service.readWorkspace("workspace-test")).nodes.every(
      (node) => node.enabled === 0,
    ),
  ).toBe(true);
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes/batch")
    .send({ ids: [first, second], action: "enable" })
    .expect(200);
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes/batch")
    .send({ ids: [first, first], action: "delete" })
    .expect(400);
  await request(app)
    .post("/subscriptions/workspace-test/workspace/nodes/batch")
    .send({ ids: [first, second], action: "delete" })
    .expect(200);
  expect((await service.readWorkspace("workspace-test")).nodes).toHaveLength(0);
  await expect(service.currentContent("workspace-test")).rejects.toMatchObject({ statusCode: 400 });
});

test("unchanged downloads reuse output and another subscription's referenced node invalidates it", async () => {
  const a = await add("当前节点");
  const other = (
    await dbRun(
      "INSERT INTO subscriptions (name, path) VALUES ('其他', 'other-sub')",
    )
  ).lastID;
  const b = (
    await NodeRepository.create({
      subscriptionId: other,
      name: "引用节点",
      originalLink: link("引用节点"),
      type: "ss",
    })
  ).lastID;
  const state = await service.readWorkspace("workspace-test");
  await service.saveSettings("workspace-test", {
    revision: state.revision,
    settings: {
      ...state.settings,
      chains: [
        {
          id: "cross",
          name: "跨订阅",
          enabled: true,
          stages: [
            { nodeIds: [a], strategy: "select" },
            { nodeIds: [b], strategy: "select" },
          ],
        },
      ],
    },
  });
  const cached = await dbQuery(
    "SELECT * FROM subscription_outputs WHERE subscription_id = ?",
    [subId],
  );
  const before = await service.currentContent("workspace-test");
  expect(await service.currentContent("workspace-test")).toBe(before);
  expect(
    await dbQuery(
      "SELECT * FROM subscription_outputs WHERE subscription_id = ?",
      [subId],
    ),
  ).toEqual(cached);
  await dbRun("UPDATE nodes SET original_link = ? WHERE id = ?", [
    link("引用节点", "cross-changed.example"),
    b,
  ]);
  expect(await service.currentContent("workspace-test")).toContain(
    "cross-changed.example",
  );
  await dbRun("DELETE FROM subscriptions WHERE id = ?", [subId]);
  expect(
    await dbQuery(
      "SELECT * FROM subscription_outputs WHERE subscription_id = ?",
      [subId],
    ),
  ).toEqual([]);
});

test("a subscription without a working output reports a configuration error and recovers after adding a node", async () => {
  const state = await service.readWorkspace("workspace-test");
  expect(state.output.available).toBe(false);
  expect(state.output.error).toBeTruthy();
  await expect(service.currentContent("workspace-test")).rejects.toMatchObject({
    statusCode: 400,
  });
  await add("新增节点");
  expect(await service.currentContent("workspace-test")).toContain("新增节点");
});

test("disabling and deleting some nodes immediately changes generated content while other nodes remain", async () => {
  const first = await add("待删除节点");
  const second = await add("保留节点");
  await service.readWorkspace("workspace-test");
  const disabled = await service.batchNodes("workspace-test", {
    ids: [first],
    action: "disable",
  });
  expect(disabled.output.current).toBe(true);
  expect(await service.currentContent("workspace-test")).not.toContain(
    "待删除节点",
  );
  await service.batchNodes("workspace-test", {
    ids: [first],
    action: "enable",
  });
  expect(await service.currentContent("workspace-test")).toContain(
    "待删除节点",
  );
  await service.batchNodes("workspace-test", {
    ids: [first],
    action: "delete",
  });
  const content = await service.currentContent("workspace-test");
  expect(content).not.toContain("待删除节点");
  expect(content).toContain("保留节点");
});

test("website testing follows the published rules including website exceptions and last-good fallback", async () => {
  await add("可用节点");
  const path = "/subscriptions/workspace-test/workspace";
  const before = await service.readWorkspace("workspace-test");
  const settings = { ...before.settings, rules: "DOMAIN,login.example.com,REJECT\nDOMAIN-SUFFIX,example.com,DIRECT" };
  const saved = await service.saveSettings("workspace-test", { revision: before.revision, settings });
  const result = await request(app).post(path + "/test-website").send({ value: "https://login.example.com/page" }).expect(200);
  expect(result.body.data).toMatchObject({ target: "REJECT", index: 1 });
  await service.saveSettings("workspace-test", {
    revision: saved.revision, settings: { ...settings, rules: "DOMAIN,login.example.com,已删除的组" },
  });
  expect((await service.readWorkspace("workspace-test")).output.current).toBe(false);
  const fallback = await request(app).post(path + "/test-website").send({ value: "example.com" }).expect(200);
  expect(fallback.body.data).toMatchObject({ target: "DIRECT", index: 2 });
});

test("workspace inventory includes only local nodes and explicit external references", async () => {
  const local = await add("本地");
  const other = (await dbRun("INSERT INTO subscriptions (name, path) VALUES ('其他', 'workspace-other')")).lastID;
  const external = (await NodeRepository.create({
    subscriptionId: other, name: "外部", originalLink: link("外部"), type: "ss",
  })).lastID;
  const state = await service.readWorkspace("workspace-test");
  expect(state.inventory.map(node => node.id)).toEqual([local]);
  const settings = { ...state.settings, chains: [
    { id: "legacy", name: "旧链", enabled: true, stages: [{ nodeIds: [local] }, { nodeIds: [external] }] },
  ] };
  await dbRun("INSERT INTO subscription_workspaces (subscription_id, settings, revision) VALUES (?, ?, 1)", [subId, JSON.stringify(settings)]);
  expect((await service.readWorkspace("workspace-test")).inventory.map(node => node.id)).toEqual([local, external]);
});

test("bad group IDs cannot create a group, and invalid layouts return a conflict", async () => {
  const state = await service.readWorkspace("workspace-test");
  await request(app).put("/subscriptions/workspace-test/groups/not-an-id").send({ name: "错误" }).expect(404);
  expect((await service.readWorkspace("workspace-test")).groups).toEqual(state.groups);
  await add("测试");
  await request(app).put("/subscriptions/workspace-test/layout").send({
    groups: state.groups.map(group => group.id), nodes: [null],
  }).expect(409);
});

test("manual node aliases survive export and edits preserve the group unless explicitly changed", async () => {
  const { generateSubscriptionContent } = require("../services/subscriptionService");
  const path = "workspace-test";
  const url = "/subscriptions/workspace-test/workspace/nodes";
  const group = (await service.changeGroup(path, null, { name: "收藏" })).groups[1];
  const response = await request(app).post(url).send({
    content: link("旧名"), name: " 自定义 ", group_id: group.id,
  }).expect(200);
  const [node] = response.body.data.nodes;
  expect(node).toMatchObject({ name: "自定义", original_link: link("自定义"), group_id: group.id });
  await dbRun("UPDATE nodes SET original_link = ? WHERE id = ?", [link("旧名"), node.id]);
  expect((await generateSubscriptionContent(path)).nodes).toBe(link("自定义"));
  const edited = await request(app).put(url + "/" + node.id).send({ content: link("改名") }).expect(200);
  expect(edited.body.data.nodes[0].group_id).toBe(group.id);
  for (const content of ["invalid", "ss://invalid", Buffer.from(link("甲") + "\n" + link("乙")).toString("base64")]) {
    await request(app).put(url + "/" + node.id).send({ content }).expect(400);
    await request(app).post(url).send({ content }).expect(400);
  }
  expect((await generateSubscriptionContent(path)).nodes).toBe(link("改名"));
  await dbRun("UPDATE nodes SET source_missing = 1 WHERE id = ?", [node.id]);
  await request(app).put(url + "/" + node.id).send({ content: link("测试") }).expect(404);
  const serviceNodes = require("../services/nodeService");
  await expect(serviceNodes.deleteNode(path, node.id)).rejects.toMatchObject({ statusCode: 404 });
  await expect(serviceNodes.toggleNode(path, node.id, false)).rejects.toMatchObject({ statusCode: 404 });
});

test("legacy reordering rejects invalid entries and rolls back a partially stale selection", async () => {
  const { reorderNodes } = require("../services/nodeService");
  const path = "workspace-test";
  const first = await add("第一个");
  const second = await add("第二个");
  const original = (await service.readWorkspace(path)).nodes;
  const move = { id: first, order: 12 };
  for (const invalid of [[move, move], [null], [{ id: first, order: "oops" }]])
    await expect(reorderNodes(path, invalid)).rejects.toMatchObject({ statusCode: 400 });
  await expect(reorderNodes(path, [move, { id: second + 100, order: 0 }])).rejects.toMatchObject({ statusCode: 409 });
  expect((await service.readWorkspace(path)).nodes).toEqual(original);
  await reorderNodes(path, [move, { id: second, order: 2 }]);
  expect((await service.readWorkspace(path)).nodes.map(node => node.id)).toEqual([second, first]);
});

test("resubmitting the same layout does not invalidate cached subscriptions", async () => {
  await add("节点");
  const state = await service.readWorkspace("workspace-test");
  const revision = () => dbQuery("SELECT value FROM configuration_revision WHERE id = 1");
  const before = await revision();
  await service.saveLayout("workspace-test", { groups: state.groups.map(group => group.id), nodes: state.nodes });
  expect(await revision()).toEqual(before);
});
