const http = require("node:http");
const zlib = require("node:zlib");
const express = require("express");
const request = require("supertest");
jest.mock("../config", () => ({ databasePath: ":memory:", defaultLanguage: "zh-CN" }));
const { getDB, initializeDatabase } = require("../database");
const { dbRun, dbQuery, NodeRepository } = require("../utils/database/operations");
const { generateSubscriptionContent, getSubscriptions } = require("../services/subscriptionService");
const { currentContent } = require("../services/workspaceService");

const app = express();
app.use(express.json());
app.use("/subscriptions", require("../routes/workspaceRoutes"));
app.use(require("../middleware/errorHandler"));
const path = "/subscriptions/source-test/workspace";
const link = (name, server, password = "demo") =>
  `ss://${Buffer.from(`aes-128-gcm:${password}`).toString("base64")}@${server}.example:443#${encodeURIComponent(name)}`;
const load = async () => (await request(app).get(path).expect(200)).body.data;
const importFeed = async (urls, group) => (
  await request(app).post(path + "/import").send({ importUrls: urls, group_id: group }).expect(200)
).body;
const refresh = (source, changes = {}) => request(app)
  .post(`${path}/sources/${source.id}/update`).send({ revision: source.revision, ...changes });

let server, origin, subId;
const feeds = new Map();
beforeAll(async () => {
  await initializeDatabase();
  server = http.createServer(async (req, res) => {
    const route = feeds.get(req.url);
    if (typeof route === "function") return route(res);
    if (!route) return res.writeHead(403).end();
    res.writeHead(200, { "Content-Encoding": "gzip" }).end(zlib.gzipSync(route.join("\n")));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await getDB().close();
});
beforeEach(async () => {
  feeds.clear();
  await dbRun("DELETE FROM nodes");
  await dbRun("DELETE FROM subscriptions");
  subId = (await dbRun("INSERT INTO subscriptions (name, path) VALUES (?, ?)", ["source test", "source-test"])).lastID;
});

test("updates parameters, preserves local alias/order/group/state, and keeps same-path feeds separate", async () => {
  feeds.set("/feed?token=alpha-secret", [link("Same name", "alpha")]);
  feeds.set("/feed?token=beta-secret", [link("Same name", "beta")]);
  const { result, data } = await importFeed([origin + "/feed?token=alpha-secret", origin + "/feed?token=beta-secret"]);
  expect(result).toMatchObject({ importedCount: 2, failedSourceCount: 0 });
  expect(data.sources).toHaveLength(2);
  expect(new Set(data.sources.map((source) => source.name)).size).toBe(2);
  expect(JSON.stringify(data)).not.toContain("-secret");
  expect(JSON.stringify(data)).not.toContain("upstream_link");
  const alpha = data.nodes.find((node) => node.original_link.includes("@alpha.example"));
  const beta = data.nodes.find((node) => node.original_link.includes("@beta.example"));
  const { lastID: group } = await dbRun("INSERT INTO node_groups (subscription_id, name) VALUES (?, 'Local')", [subId]);
  await request(app).put(path + "/nodes/" + alpha.id).send({
    name: "Local alias", content: alpha.original_link, group_id: group,
  }).expect(200);
  await request(app).post(path + "/nodes/batch").send({ ids: [alpha.id], action: "disable" }).expect(200);
  const source = data.sources.find((entry) => entry.id === alpha.source_id);
  feeds.set("/feed?token=alpha-secret", [link("Same name", "new-alpha", "new-password"), link("Extra", "extra")]);
  const updated = (await refresh(source, { groupId: group }).expect(200)).body;
  expect(updated.result).toMatchObject({ importedCount: 1, updatedCount: 1 });
  expect(updated.data.nodes.find((node) => node.id === alpha.id)).toMatchObject({
    name: "Local alias", node_order: alpha.node_order, group_id: group,
    enabled: 0, original_link: link("Local alias", "new-alpha", "new-password"),
  });
  expect(updated.data.nodes.find((node) => node.id === beta.id)).toEqual(beta);
  expect(updated.data.nodes.find((node) => node.name === "Extra").group_id).toBe(group);
  const repeated = await importFeed(origin + "/feed?token=alpha-secret");
  expect(repeated.result).toMatchObject({ importedCount: 0, updatedCount: 0, skippedCount: 2 });
  await refresh(source).expect(409);
});

test("omits missing nodes and broken chain paths, restores them by ID, and honors local deletion", async () => {
  const entrance = link("入口", "entry");
  const exit = link("落地", "exit");
  feeds.set("/feed", [entrance, exit]);
  const { data } = await importFeed(origin + "/feed");
  const entryId = data.nodes.find((node) => node.name === "入口").id;
  const exitId = data.nodes.find((node) => node.name === "落地").id;
  const chains = [{
    id: "path", name: "完整代理链", enabled: true,
    stages: [{ nodeIds: [entryId], strategy: "select" }, { nodeIds: [exitId], strategy: "select" }],
  }];
  await request(app).put(path).send({ revision: data.revision, settings: { ...data.settings, chains } }).expect(200);
  expect(await currentContent("source-test")).toContain("dialer-proxy");
  feeds.set("/feed", [entrance]);
  const removed = (await refresh(data.sources[0]).expect(200)).body;
  expect(removed.result.removedCount).toBe(1);
  expect(removed.data.nodes.map(node => node.id)).toEqual([entryId]);
  expect(removed.data.inventory.some(node => node.id === exitId)).toBe(false);
  expect(await NodeRepository.findBySubscriptionPath("source-test")).toHaveLength(1);
  expect((await getSubscriptions()).find(sub => sub.id === subId).nodeCount).toBe(1);
  expect(removed.data.settings.chains).toEqual(chains);
  expect(await currentContent("source-test")).not.toMatch(/exit\.example|dialer-proxy/);
  const preview = await request(app).post(path + "/preview").expect(200);
  expect(preview.body.data).not.toMatch(/exit\.example|dialer-proxy/);
  expect((await generateSubscriptionContent("source-test")).nodes).toBe(entrance);

  feeds.set("/feed", [entrance, exit]);
  const returned = (await refresh(removed.data.sources[0]).expect(200)).body.data;
  expect(returned.nodes.find((node) => node.id === exitId).source_missing).toBe(0);
  expect(await currentContent("source-test")).toContain("dialer-proxy");

  await request(app).post(path + "/nodes/batch").send({ ids: [exitId], action: "delete" }).expect(200);
  const hidden = (await refresh(returned.sources[0]).expect(200)).body.data;
  expect(hidden.nodes.map((node) => node.id)).toEqual([entryId]);
  expect(hidden.sources[0].excludedCount).toBe(1);
  expect(await currentContent("source-test")).not.toContain("exit.example");
  await request(app).post(`${path}/sources/${hidden.sources[0].id}/restore`).expect(200);
  expect(await currentContent("source-test")).toContain("dialer-proxy");
  await request(app).delete(`${path}/sources/${hidden.sources[0].id}`).expect(200);
  const detached = await load();
  expect(detached.sources).toEqual([]);
  expect(detached.nodes.map((node) => node.id)).toEqual([entryId, exitId]);
  expect(detached.nodes.every((node) => node.source_id === null)).toBe(true);
});

test("a complete empty source removes its remaining nodes while a partial parse retains them", async () => {
  const route = origin + "/feed";
  feeds.set("/feed", [link("First", "first"), link("Second", "second")]);
  feeds.set("/other", [link("Other source", "other")]);
  const { data } = await importFeed([route, origin + "/other"]);
  const source = data.sources.find(item => item.id === data.nodes.find(node => node.name === "First").source_id);

  feeds.set("/feed", [link("First", "first"), "payload that failed to parse"]);
  const partial = (await refresh(source).expect(200)).body;
  expect(partial.result.removedCount).toBe(0);
  expect(partial.data.nodes.map(node => node.name).sort()).toEqual(["First", "Other source", "Second"]);

  feeds.set("/feed", ["proxies: []"]);
  const emptied = (await refresh(partial.data.sources.find(item => item.id === source.id)).expect(200)).body;
  expect(emptied.result.removedCount).toBe(2);
  expect(emptied.data.nodes.map(node => node.name)).toEqual(["Other source"]);
  expect(emptied.data.sources.some(item => item.id === source.id)).toBe(true);
  const config = await currentContent("source-test");
  expect(config).toContain("other.example");
  expect(config).not.toMatch(/(?:first|second)\.example/);
});

test("uses the stored legacy address for updates and saves it after a successful download", async () => {
  const original = link("Old name", "old");
  const oldId = (await NodeRepository.create({
    subscriptionId: subId, name: "Old name", originalLink: original, type: "ss",
    sourceName: "Old provider", sourceUrl: origin + "/legacy",
  })).lastID;
  const { lastID: id } = await dbRun(
    "INSERT INTO node_sources (subscription_id, name, legacy_key) VALUES (?, ?, ?)", [subId, "Old provider", origin + "/legacy"],
  );
  await dbRun("UPDATE nodes SET source_id = ?, upstream_link = original_link WHERE id = ?", [id, oldId]);
  const old = await load();
  expect(old.sources[0]).toMatchObject({ connected: 1, updated_at: null });
  expect(JSON.stringify(old.sources)).not.toContain(origin);
  await refresh(old.sources[0]).expect(502);
  expect(await dbQuery("SELECT import_url FROM node_sources WHERE id = ?", [id])).toEqual([{ import_url: null }]);
  await refresh(old.sources[0], { url: origin + "/bad-token" }).expect(502);
  expect(await load()).toEqual(old);
  feeds.set("/legacy?token=correct", [link("Old name", "new")]);
  feeds.set("/legacy", (res) => res.writeHead(307, { Location: "/legacy?token=correct" }).end());
  const connected = (await refresh(old.sources[0]).expect(200)).body.data;
  expect(connected.sources[0].connected).toBe(1);
  expect(await dbQuery("SELECT import_url FROM node_sources WHERE id = ?", [id])).toEqual([{ import_url: origin + "/legacy" }]);
  expect(connected.nodes[0]).toMatchObject({ id: oldId, original_link: link("Old name", "new") });
  feeds.set("/legacy?token=correct", []);
  await refresh(connected.sources[0]).expect(400);
  expect(await currentContent("source-test")).toContain("new.example");
});

test("legacy source names alone can be given an address through the same source editor", async () => {
  const { lastID: id } = await dbRun(
    "INSERT INTO node_sources (subscription_id, name, legacy_key) VALUES (?, ?, ?)", [subId, "Provider", "provider.example"],
  );
  const [source] = (await load()).sources;
  expect(source).toMatchObject({ id, connected: 0 });
  await refresh(source).expect(400);
  feeds.set("/feed", [link("Valid", "first")]);
  const response = await refresh(source, { url: origin + "/feed" }).expect(200);
  expect(response.body.data.sources[0]).toMatchObject({ id, connected: 1 });
});

test("reports which addresses failed and preserves the result of other sources", async () => {
  feeds.set("/good", [link("Valid", "good")]);
  const urls = [origin + "/good", origin + "/good#duplicate", origin + "/bad?token=failure-secret"];
  const { result, data } = await importFeed(urls);
  expect(result).toMatchObject({
    importedCount: 1, failedSourceCount: 1, sourceCount: 2,
    failures: [{ index: 2, message: "获取订阅内容失败：HTTP 403" }],
  });
  expect(JSON.stringify({ result, data })).not.toContain("failure-secret");
  expect(data.sources).toHaveLength(1);
});

test("a delayed refresh cannot recreate a removed source or overwrite a later refresh", async () => {
  feeds.set("/feed", [link("Node", "first")]);
  const { data } = await importFeed(origin + "/feed");
  const source = data.sources[0];
  let finishRequest;
  let receivedRequest;
  const waiting = new Promise((resolve) => { receivedRequest = resolve; });
  feeds.set("/slow", (res) => {
    finishRequest = () => res.end(link("Node", "stale"));
    receivedRequest();
  });
  const stale = refresh(source, { url: origin + "/slow" }).expect(409).then(() => {});
  await waiting;
  feeds.set("/feed", [link("Node", "latest")]);
  await refresh(source).expect(200);
  finishRequest();
  await stale;
  expect((await load()).nodes[0].original_link).toContain("latest.example");
  await request(app).delete(`${path}/sources/${source.id}`).expect(200);
  await refresh(source).expect(404);
  expect(await dbQuery("SELECT id FROM node_sources")).toEqual([]);
});
