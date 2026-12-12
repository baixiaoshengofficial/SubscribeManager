const { randomUUID, createHash } = require("node:crypto");
const { dbQuery, withTransaction } = require("../utils/database/operations");
const { getProtocolFactory } = require("../protocols/ProtocolFactory");
const ApiError = require("../utils/ApiError");
const logger = require("../utils/logger");
const { batchSize, additionalTests, downloadMethods, downloadBudgets } = require("./configuration/nodeTestMethods");

const agents = require("./agentConnections");
const jobs = new Map();
const running = new Map();
const accepted = new Set(["ok", "timeout", "unreachable", "probe_failed", "unsupported", "restricted", "invalid", "unavailable"]);
const diagnosticStages = new Set(["request", "tunnel_http", "site_http", "content_type", "body"]);
const fail = (status, message) => { throw new ApiError(status, message); };
const digest = value => createHash("sha256").update(value).digest("base64url");
const latencyKey = node => digest(node.original_link);
const online = id => agents.socketFor(id)?.readyState === 1;

function endJob(job, error = "") {
  if (job.status !== "running") return;
  clearTimeout(job.timer);
  job.status = error ? "failed" : "ready";
  job.error = error;
  job.finishedAt = Date.now();
  if (running.get(job.testerId) === job) running.delete(job.testerId);
  delete job.targets;
}

function expireJobs() {
  for (const [id, job] of jobs) {
    if (job.finishedAt && Date.now() - job.finishedAt > 5 * 60_000) jobs.delete(id);
  }
}

agents.onDisconnect((id, reason) => {
  if (running.has(id)) endJob(running.get(id), reason);
});

function targetFor(node) {
  const target = { nodeId: node.id, key: latencyKey(node) };
  try {
    const factory = getProtocolFactory();
    const parsed = factory.parseNode(node.original_link);
    const proxy = parsed && factory.convertNodeFormat(parsed, "clash");
    if (proxy && typeof proxy === "object") {
      return { ...target, proxy: { ...proxy, name: "node-" + node.id } };
    }
  } catch {}
  return { ...target, status: "invalid" };
}

async function startJob(owner, path, { testerId, ids, method = "proxy", downloadBytes }) {
  expireJobs();
  if (method !== "proxy" && !additionalTests.has(method)) fail(400, "测速方式无效");
  const download = downloadMethods.has(method);
  if (downloadBytes !== undefined && (!download || !downloadBudgets.includes(downloadBytes))) fail(400, "下载流量上限无效");
  if (!Array.isArray(ids) || !ids.length || ids.length > (download ? 1 : batchSize) ||
      ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length)
    fail(400, "请选择当前订阅中的节点");
  if (!online(testerId)) fail(409, "请选择在线的家用测速端");
  const nodes = await dbQuery(
    `SELECT n.id, n.original_link FROM nodes n JOIN subscriptions s ON s.id = n.subscription_id
     WHERE s.path = ? AND n.source_excluded = 0 AND n.source_missing = 0 AND n.id IN (${ids.map(() => "?").join(",")})`,
    [path, ...ids],
  );
  if (nodes.length !== ids.length) fail(409, "节点列表已变动，请刷新后重试");
  const socket = agents.socketFor(testerId);
  if (socket?.readyState !== 1) fail(409, "测速端已离线");
  if (method !== "proxy" && !socket.testMethods.includes(method)) fail(409, "请更新测速 Agent 后再使用此方式");
  if (downloadBytes > downloadBudgets[0] && !socket.downloadBudgets) fail(409, "请升级 Agent 后再使用较大的下载流量");
  if (running.has(testerId)) fail(409, "测速端正在检测其他节点");
  const id = randomUUID();
  const targets = nodes.map(targetFor);
  const job = { id, owner, testerId, targets, method, status: "running" };
  job.timer = setTimeout(() => endJob(job, "测速超时，请重试"), download ? 65_000 : 55_000);
  job.timer.unref();
  jobs.set(id, job);
  running.set(testerId, job);
  socket.send(JSON.stringify({
    type: "run", id, method, targets: targets.map(({ key, ...target }) => target),
    ...(downloadBytes !== undefined ? { downloadBytes } : {}),
  }), error => { if (error) endJob(job, "测速端连接失败，请重试"); });
  return { id };
}

async function finishJob(testerId, socket, message) {
  const job = running.get(testerId);
  if (!job || job.id !== message.id || agents.socketFor(testerId) !== socket || job.saving) return;
  if (message.type === "failed") return endJob(job, "测速端未能执行任务，请查看 Agent 日志");
  if (message.type !== "result" || !Array.isArray(message.results) || message.results.length !== job.targets.length)
    return endJob(job, "测速端返回的数据不完整");
  const values = new Map(message.results.map(result => [result?.nodeId, result]));
  const download = downloadMethods.has(job.method);
  const results = [];
  const failures = [];
  for (const target of job.targets) {
    const result = values.get(target.nodeId);
    if (!result || !accepted.has(result.status) || (target.status && result.status !== target.status))
      return endJob(job, "测速端返回的数据格式不正确");
    const ok = result.status === "ok";
    const ms = ok && !download ? result.ms : null;
    const bytesPerSecond = ok && download ? result.bytesPerSecond : null;
    if (ok && (download ? !Number.isSafeInteger(bytesPerSecond) || bytesPerSecond <= 0
      : !Number.isFinite(ms) || ms < 0 || ms > 30000)) return endJob(job, "测速端返回的数据格式不正确");
    results.push({ ...target, status: result.status, ms, bytesPerSecond });
    if (!ok) {
      const { stage, httpStatus, ipFamily } = result;
      failures.push({
        nodeId: target.nodeId, status: result.status,
        ...(diagnosticStages.has(stage) ? { stage } : {}),
        ...(Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? { httpStatus } : {}),
        ...(ipFamily === 4 || ipFamily === 6 ? { ipFamily } : {}),
      });
    }
  }
  if (failures.length)
    logger.warn("Agent speed test reported failures", {
      jobId: job.id, method: job.method, version: socket.agentVersion, core: socket.coreVersion, failures,
    });
  job.saving = true;
  try {
    await withTransaction(async db => {
      if (!(await db.get("SELECT id FROM node_speed_testers WHERE id = ?", [testerId]))) return;
      const at = new Date().toISOString();
      for (const result of results) {
        const node = await db.get("SELECT original_link FROM nodes WHERE id = ? AND source_excluded = 0 AND source_missing = 0", [result.nodeId]);
        if (!node || latencyKey(node) !== result.key) continue;
        await db.run(
          `INSERT INTO node_speed_results (tester_id, node_id, method, endpoint_key, status, ms, bytes_per_second, checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tester_id, node_id, method) DO UPDATE SET
           endpoint_key = excluded.endpoint_key, status = excluded.status, ms = excluded.ms,
           bytes_per_second = excluded.bytes_per_second, checked_at = excluded.checked_at`,
          [testerId, result.nodeId, job.method, result.key, result.status, result.ms, result.bytesPerSecond, at],
        );
      }
    });
    endJob(job);
  } catch {
    endJob(job, "测速结果未能保存，请重试");
  }
}

function progress(owner, jobId) {
  expireJobs();
  const job = jobs.get(jobId);
  if (!job || job.owner !== owner) fail(404, "测速任务已结束或不存在");
  return { status: job.status, error: job.error || "" };
}

async function readings(db, path, testerId) {
  if (typeof testerId !== "string" || !testerId) return [];
  const rows = await db.all(
    `SELECT r.node_id AS nodeId, r.method, r.endpoint_key AS key, r.status, r.ms,
       r.bytes_per_second AS bytesPerSecond, r.checked_at AS checkedAt, n.original_link
     FROM node_speed_results r JOIN nodes n ON n.id = r.node_id JOIN subscriptions s ON n.subscription_id = s.id
     WHERE s.path = ? AND r.tester_id = ? AND n.source_excluded = 0 AND n.source_missing = 0`,
    [path, testerId],
  );
  return rows.flatMap(({ original_link, ...row }) => row.key === latencyKey({ original_link }) ? [row] : []);
}

module.exports = { startJob, finishJob, progress, readings };
