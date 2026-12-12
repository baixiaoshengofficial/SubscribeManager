const { createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const { dbQuery, dbRun, withTransaction } = require("../utils/database/operations");
const ApiError = require("../utils/ApiError");
const logger = require("../utils/logger");

const connections = require("./agentConnections");
const { disconnect, socketFor, onDisconnect } = connections;
const digest = value => createHash("sha256").update(value).digest("base64url");
const notFound = () => new ApiError(404, "Agent 不存在");
const { downloadBudgets } = require("./configuration/nodeTestMethods");

function present({ agent_version, ...record }) {
  const socket = socketFor(record.id);
  const online = socket?.readyState === 1;
  const version = online ? socket.agentVersion : agent_version;
  const methods = online ? socket.testMethods : [];
  return {
    ...record, online, ...(version ? { version } : {}), ...(methods.length ? { testMethods: methods } : {}),
    ...(online && socket.downloadBudgets ? { downloadBudgets } : {}),
  };
}

function agentName(input) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 60) throw new ApiError(400, "请输入 1–60 个字的 Agent 名称");
  return name;
}

async function list() {
  const rows = await dbQuery("SELECT id, name, agent_version FROM node_speed_testers ORDER BY created_at, id");
  return rows.map(present);
}

async function get(id) {
  const [record] = await dbQuery("SELECT id, name, agent_version FROM node_speed_testers WHERE id = ?", [id]);
  if (!record) throw notFound();
  return present(record);
}

async function create(input) {
  const name = agentName(input);
  const id = randomUUID();
  const token = randomBytes(32).toString("base64url");
  await dbRun(
    "INSERT INTO node_speed_testers (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
    [id, name, digest(token), new Date().toISOString()],
  );
  return { id, name, ticket: id + "." + token };
}

async function update(id, input) {
  const name = agentName(input);
  const { changes } = await dbRun("UPDATE node_speed_testers SET name = ? WHERE id = ?", [name, id]);
  if (!changes) throw notFound();
  return get(id);
}

async function rotate(id) {
  const token = randomBytes(32).toString("base64url");
  const { changes } = await dbRun("UPDATE node_speed_testers SET token_hash = ? WHERE id = ?", [digest(token), id]);
  if (!changes) throw notFound();
  disconnect(id, "Agent 已重新配对，请重试测速", 4001, "revoked");
  return { id, ticket: id + "." + token };
}

async function remove(id) {
  await withTransaction(async db => {
    const { changes } = await db.run("DELETE FROM node_speed_testers WHERE id = ?", [id]);
    if (!changes) throw notFound();
    await db.run("DELETE FROM node_speed_results WHERE tester_id = ?", [id]);
  });
  disconnect(id, "Agent 已删除", 4001, "revoked");
}

async function authenticate(ticket) {
  const parts = /^([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/.exec(ticket || "");
  if (!parts) return null;
  const [record] = await dbQuery("SELECT token_hash FROM node_speed_testers WHERE id = ?", [parts[1]]);
  const expected = Buffer.from(digest(parts[2]));
  const registered = Buffer.from(record?.token_hash || "");
  return registered.length === expected.length && timingSafeEqual(registered, expected) ? parts[1] : null;
}

function attach(id, socket, reportedVersion, reportedTests, reportedCore) {
  const version = connections.attach(id, socket, reportedVersion, reportedTests, reportedCore);
  void dbRun("UPDATE node_speed_testers SET agent_version = ? WHERE id = ? AND agent_version IS NOT ?",
    [version, id, version]).catch(error => logger.error("Could not save Agent version", { message: error.message }));
}

module.exports = { list, get, create, update, rotate, remove, authenticate, attach, socketFor, onDisconnect };
