const express = require("express");
const request = require("supertest");
const { WebSocket } = require("ws");
const { once } = require("node:events");
jest.mock("../config", () => ({ databasePath: ":memory:" }));
const probe = require("../resources/subscribemanager-latency.cjs");
const { initializeDatabase, getDB } = require("../database");
const { dbRun, NodeRepository } = require("../utils/database/operations");
const { installLatencySocket } = require("../routes/nodeLatencySocket");

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.sessionID = req.get("X-Test-Session") || "test-browser"; next(); });
app.use("/latency", require("../routes/nodeLatencyRoutes"));
app.use("/agents", require("../routes/agentRoutes"));
app.use("/agent-install", require("../routes/agentInstallRoutes"));
app.use("/subscriptions", require("../routes/workspaceRoutes"));
app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
const path = "/subscriptions/latency-test/workspace";
const link = (host, name) => `ss://YWVzLTEyOC1nY206ZGVtbw@${host}:443#${encodeURIComponent(name)}`;
let server, subId, wsURL;
const sockets = [];

beforeAll(async () => {
  await initializeDatabase();
  server = app.listen(0, "127.0.0.1");
  installLatencySocket(server);
  await once(server, "listening");
  wsURL = `ws://127.0.0.1:${server.address().port}/api/latency-device/socket`;
});
afterEach(() => {
  for (const socket of sockets.splice(0)) socket.terminate();
});
afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  await getDB().close();
});
beforeEach(async () => {
  for (const table of ["nodes", "subscriptions", "node_speed_testers", "node_speed_results"])
    await dbRun("DELETE FROM " + table);
  subId = (await dbRun("INSERT INTO subscriptions (name, path) VALUES ('延迟测试', 'latency-test')")).lastID;
});

async function add(host, name, subscriptionId = subId) {
  return (await NodeRepository.create({
    subscriptionId, name, originalLink: link(host, name), type: "ss",
  })).lastID;
}
async function tester(name) {
  return (await request(app).post("/latency/testers").send({ name }).expect(200)).body.data;
}
async function connect(device, version, methods) {
  const headers = version ? { "X-Subscribe-Manager-Agent-Version": version } : {};
  if (methods) headers["X-Subscribe-Manager-Agent-Tests"] = methods;
  const socket = new WebSocket(wsURL, ["sm-home-test-v1", "key." + device.ticket], { headers });
  sockets.push(socket);
  await once(socket, "open");
  return socket;
}
async function waitForJob(id, status) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const { body } = await request(app).get("/latency/jobs/" + id).expect(200);
    if (body.data.status === status) return body.data;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error("Job did not reach " + status);
}
async function run(socket, device, ids, outcomes, method, downloadBytes) {
  const incoming = once(socket, "message");
  const { body } = await request(app).post(path + "/node-latency").send({ testerId: device.id, ids, method, downloadBytes }).expect(200);
  const [data] = await incoming;
  const job = JSON.parse(data);
  expect(job.id).toBe(body.data.id);
  expect(job.method).toBe(method || "proxy");
  socket.send(JSON.stringify({
    type: "result", id: job.id,
    results: job.targets.map(target => ({ nodeId: target.nodeId, ...outcomes(target.nodeId) })),
  }));
  await waitForJob(job.id, "ready");
  return job;
}

test("the home agent blocks local and reserved destinations", () => {
  for (const address of ["127.0.0.1", "10.0.0.10", "100.100.100.200", "169.254.169.254",
    "168.63.129.16", "192.168.3.4", "224.1.1.1", "::1", "::ffff:127.0.0.1", "fe80::1", "fd00::1", "2002:7f00:1::1"]) {
    expect(probe.isPublicAddress(address)).toBe(false);
  }
  expect(probe.isPublicAddress("8.8.8.8")).toBe(true);
});

test("persistent testers authenticate by token, report online, and take only jobs for current subscription nodes", async () => {
  const id = await add("edge.example", "节点");
  const other = (await dbRun("INSERT INTO subscriptions (name, path) VALUES ('其他', 'other')")).lastID;
  const foreign = await add("other.example", "其他节点", other);
  const device = await tester("家庭");
  const rejected = new WebSocket(wsURL, ["sm-home-test-v1", "key.invalid"]);
  sockets.push(rejected);
  await expect(once(rejected, "open")).rejects.toThrow("401");
  await request(app).post(path + "/node-latency").send({ testerId: device.id, ids: [id] }).expect(409);
  const socket = await connect(device);
  const list = (await request(app).get("/latency/testers").expect(200)).body.data;
  expect(list).toEqual([{ id: device.id, name: "家庭", online: true }]);
  await request(app).post(path + "/node-latency").send({ testerId: device.id, ids: [foreign] }).expect(409);
  const job = await run(socket, device, [id], () => ({ status: "ok", ms: 122 }));
  expect(job.targets[0]).toMatchObject({ nodeId: id, proxy: { server: "edge.example", port: 443, type: "ss" } });
  await request(app).get("/latency/jobs/" + job.id).set("X-Test-Session", "different").expect(404);
  const close = once(socket, "close");
  await request(app).delete("/latency/testers/" + device.id).expect(200);
  expect((await close)[0]).toBe(4001);
  expect((await request(app).get("/latency/testers").expect(200)).body.data).toEqual([]);
});

test("saved readings are separate by tester and stale endpoint results are ignored by sorting", async () => {
  const slow = await add("slow.example", "慢");
  const other = await add("other.example", "未测");
  const fast = await add("fast.example", "快");
  const a = await tester("家庭");
  const b = await tester("办公室");
  await run(await connect(a), a, [slow, fast], id => ({ status: "ok", ms: id === fast ? 40 : 150 }));
  await run(await connect(b), b, [slow, fast], id => ({ status: "ok", ms: id === fast ? 140 : 50 }));
  const sorted = await request(app).put(path + "/node-order")
    .send({ by: "latency", testerId: a.id, scope: "group" }).expect(200);
  expect(sorted.body.data.nodes.map(node => node.id)).toEqual([fast, slow, other]);
  const reversed = await request(app).put(path + "/node-order")
    .send({ by: "latency", testerId: b.id, scope: "group" }).expect(200);
  expect(reversed.body.data.nodes.map(node => node.id)).toEqual([slow, fast, other]);
  await request(app).put(path + "/nodes/" + fast).send({ name: "新地址", content: link("changed.example", "新地址") }).expect(200);
  const result = await request(app).get(path + "/node-latency").query({ testerId: a.id }).expect(200);
  expect(result.body.data.map(item => item.nodeId)).toEqual([slow]);
});

test("Agent CRUD and reinstall preserve device identity and revoke the old pairing", async () => {
  await request(app).post("/agents").send({ name: " " }).expect(400);
  const { body: { data: created } } = await request(app).post("/agents").send({ name: " Home " }).expect(200);
  expect(created).toMatchObject({ name: "Home", installer: expect.stringMatching(/SubscribeManager-Agent\/releases\/download\/|^\/api\/agent-install\//) });
  const socket = await connect(created);
  const endpoint = "/agents/" + created.id;
  const { body: { data: renamed } } = await request(app).put(endpoint).send({ name: "Router" }).expect(200);
  expect(renamed).toEqual({ id: created.id, name: "Router", online: true });
  const closed = once(socket, "close");
  const { body: { data: pairing } } = await request(app).post(endpoint + "/install").expect(200);
  expect(pairing.ticket).not.toBe(created.ticket);
  expect((await closed)[0]).toBe(4001);
  const rejected = new WebSocket(wsURL, ["sm-home-test-v1", "key." + created.ticket]);
  sockets.push(rejected);
  await expect(once(rejected, "open")).rejects.toThrow("401");
  const paired = await connect(pairing);
  const { body: { data: details } } = await request(app).get(endpoint).expect(200);
  expect(details).toEqual(renamed);
  const disconnected = once(paired, "close");
  await request(app).delete(endpoint).expect(200);
  expect((await disconnected)[0]).toBe(4001);
  await request(app).get(endpoint).expect(404);
  expect((await request(app).get("/agents")).body.data).toEqual([]);
});

test("Agent capabilities gate test jobs and each measurement is saved independently", async () => {
  const slow = await add("slow.example", "慢");
  const fast = await add("fast.example", "快");
  const legacy = await tester("旧版");
  await connect(legacy, "v0.1.7", "tcp,icmp,download");
  await request(app).post(path + "/node-latency")
    .send({ testerId: legacy.id, ids: [fast], method: "download-multi" }).expect(409);

  const device = await tester("新版");
  const socket = await connect(device, "v0.1.8", "tcp,icmp,download,download-multi,unknown");
  const { body: { data: agents } } = await request(app).get("/agents").expect(200);
  expect(agents.find(agent => agent.id === device.id).testMethods).toEqual(["tcp", "icmp", "download", "download-multi"]);
  await request(app).post(path + "/node-latency")
    .send({ testerId: device.id, ids: [slow, fast], method: "download" }).expect(400);
  await request(app).post(path + "/node-latency")
    .send({ testerId: device.id, ids: [slow, fast], method: "download-multi" }).expect(400);
  await request(app).post(path + "/node-latency")
    .send({ testerId: device.id, ids: [fast], method: "unknown" }).expect(400);

  await run(socket, device, [fast], () => ({ status: "ok", ms: 175 }));
  await run(socket, device, [fast], () => ({ status: "ok", ms: 0 }), "tcp");
  await run(socket, device, [fast], () => ({ status: "unavailable" }), "icmp");
  await run(socket, device, [slow], () => ({ status: "ok", bytesPerSecond: 100_000 }), "download");
  await run(socket, device, [fast], () => ({ status: "ok", bytesPerSecond: 1_500_000 }), "download");
  await run(socket, device, [slow], () => ({ status: "ok", bytesPerSecond: 3_000_000 }), "download-multi");
  await run(socket, device, [fast], () => ({ status: "ok", bytesPerSecond: 2_500_000 }), "download-multi");

  const { body: { data: results } } = await request(app).get(path + "/node-latency")
    .query({ testerId: device.id }).expect(200);
  expect(results.filter(result => result.nodeId === fast)).toEqual(expect.arrayContaining([
    expect.objectContaining({ method: "proxy", ms: 175 }),
    expect.objectContaining({ method: "tcp", ms: 0 }),
    expect.objectContaining({ method: "icmp", status: "unavailable", ms: null }),
    expect.objectContaining({ method: "download", bytesPerSecond: 1_500_000, ms: null }),
    expect.objectContaining({ method: "download-multi", bytesPerSecond: 2_500_000, ms: null }),
  ]));
  await run(socket, device, [slow], () => ({ status: "ok", ms: 14 }), "icmp");
  for (const [by, expected] of [["tcp", [fast, slow]], ["icmp", [slow, fast]]]) {
    const response = await request(app).put(path + "/node-order")
      .send({ by, testerId: device.id, scope: "group" }).expect(200);
    expect(response.body.data.nodes.map(node => node.id)).toEqual(expected);
  }
  const sorted = await request(app).put(path + "/node-order")
    .send({ by: "download", testerId: device.id, scope: "group" }).expect(200);
  expect(sorted.body.data.nodes.map(node => node.id)).toEqual([fast, slow]);
  const multiSorted = await request(app).put(path + "/node-order")
    .send({ by: "download-multi", testerId: device.id, scope: "group" }).expect(200);
  expect(multiSorted.body.data.nodes.map(node => node.id)).toEqual([slow, fast]);
});

test("the public Agent installer exposes only the configured release and its published files", async () => {
  const { version } = require("../../config/agent-release.json");
  await request(app).get("/agent-install/unsupported/install.sh").expect(404);
  await request(app).get(`/agent-install/${version}/agent-release.json`).expect(404);
  await request(app).get(`/agent-install/${version}/%2e%2e%2fversion.json`).expect(404);
});

test("the gigabit download limit is negotiated with newer agents and sent to the device", async () => {
  const id = await add("edge.example", "下载测速");
  const old = await tester("旧设备");
  await connect(old, "v0.1.9", "download-multi,download-budget");
  const input = { ids: [id], method: "download-multi", downloadBytes: 1_000_000_000 };
  await request(app).post(path + "/node-latency").send({ ...input, testerId: old.id }).expect(409);

  const device = await tester("设备");
  const socket = await connect(device, "v0.1.10", "download-multi,chunked-download");
  const { body } = await request(app).get("/agents").expect(200);
  expect(body.data.find(agent => agent.id === device.id).downloadBudgets).toEqual([25_000_000, 250_000_000, 1_000_000_000]);
  await request(app).post(path + "/node-latency").send({ ...input, testerId: device.id, downloadBytes: 5_000_000_000 }).expect(400);
  const log = jest.spyOn(require("../utils/logger"), "warn").mockImplementation(() => {});
  const job = await run(socket, device, [id], () => ({
    status: "probe_failed", stage: "site_http", httpStatus: 403, ipFamily: 6, detail: "must not be logged",
  }), input.method, input.downloadBytes);
  expect(job.downloadBytes).toBe(1_000_000_000);
  expect(log).toHaveBeenCalledWith("Agent speed test reported failures", {
    jobId: job.id, method: input.method, version: "v0.1.10", core: null,
    failures: [{ nodeId: id, status: "probe_failed", stage: "site_http", httpStatus: 403, ipFamily: 6 }],
  });
  log.mockRestore();
  const result = await request(app).get(path + "/node-latency").query({ testerId: device.id }).expect(200);
  expect(result.body.data[0].status).toBe("probe_failed");
});

test("the management API reports the connected Agent version and retains it while offline", async () => {
  const device = await tester("有版本的 Agent");
  const endpoint = "/agents/" + device.id;
  const socket = await connect(device, "v0.1.4");
  const { body: list } = await request(app).get("/agents").expect(200);
  expect(list.installerVersion).toBe(require("../../config/agent-release.json").version);
  expect(list.data).toEqual([{ id: device.id, name: device.name, online: true, version: "v0.1.4" }]);
  expect((await request(app).put(endpoint).send({ name: "改名" }).expect(200)).body.data.version).toBe("v0.1.4");

  const closed = once(socket, "close");
  const { body: { data: pairing } } = await request(app).post(endpoint + "/install").expect(200);
  await closed;
  expect((await request(app).get(endpoint).expect(200)).body.data)
    .toMatchObject({ online: false, version: "v0.1.4" });

  await connect(pairing, "invalid version");
  expect((await request(app).get(endpoint).expect(200)).body.data)
    .toEqual({ id: device.id, name: "改名", online: true });
});
