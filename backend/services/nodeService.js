const { dbRun, withTransaction, NodeRepository, SubscriptionRepository } = require("../utils/database/operations");
const { ERROR_CODES } = require("../utils/constants");
const ApiError = require("../utils/ApiError");
const { normalizeManualNode } = require("../utils/validators/singleNode");
const { destination } = require("./nodeGroups");

async function requireSubscriptionId(path) {
  const [subscription] = await SubscriptionRepository.findByPath(path);
  if (!subscription) throw new ApiError(404, ERROR_CODES.SUBSCRIPTION_NOT_FOUND);
  return subscription.id;
}

async function getNodes(subscriptionPath) {
  const nodes = await NodeRepository.findBySubscriptionPath(subscriptionPath);
  return nodes.map(({ source_url: _sourceUrl, ...node }) => node);
}

function requireChanged({ changes }) {
  if (!changes) throw new ApiError(404, "节点不存在");
}

async function ensureNameAvailable(db, subscriptionId, name, nodeId = null) {
  const duplicate = await db.get(
    `SELECT id FROM nodes WHERE subscription_id = ? AND source_missing = 0 AND source_excluded = 0
     AND trim(name) = ? AND id IS NOT ? LIMIT 1`,
    [subscriptionId, name, nodeId],
  );
  if (duplicate) throw new ApiError(400, "nodes.duplicate_node");
}

async function createNode(subscriptionPath, name, content, order, groupId) {
  const node = normalizeManualNode(content, name);
  return withTransaction(async db => {
    const subscriptionId = await requireSubscriptionId(subscriptionPath);
    const group = await destination(db, subscriptionId, groupId);
    await ensureNameAvailable(db, subscriptionId, node.name);
    const nodeOrder = order ?? (await db.get(
      "SELECT COALESCE(MAX(node_order), -1) + 1 AS next FROM nodes WHERE subscription_id = ?",
      [subscriptionId],
    )).next;
    await NodeRepository.create({ subscriptionId, ...node, nodeOrder, groupId: group });
  });
}

async function updateNode(subscriptionPath, nodeId, content, name, groupId) {
  const node = normalizeManualNode(content, name);
  return withTransaction(async db => {
    const subscriptionId = await requireSubscriptionId(subscriptionPath);
    const existing = await db.get(
      "SELECT name, group_id FROM nodes WHERE id = ? AND subscription_id = ? AND source_excluded = 0 AND source_missing = 0",
      [nodeId, subscriptionId],
    );
    if (!existing) throw new ApiError(404, "节点不存在");
    if (node.name !== existing.name) await ensureNameAvailable(db, subscriptionId, node.name, nodeId);
    const group = groupId === undefined ? existing.group_id : await destination(db, subscriptionId, groupId);
    await db.run(
      "UPDATE nodes SET original_link = ?, name = ?, type = ?, group_id = ? WHERE id = ? AND subscription_id = ?",
      [node.originalLink, node.name, node.type, group, nodeId, subscriptionId],
    );
  });
}

async function deleteNode(subscriptionPath, nodeId) {
  const subscriptionId = await requireSubscriptionId(subscriptionPath);
  requireChanged(await NodeRepository.remove(subscriptionId, [nodeId]));
}

async function toggleNode(subscriptionPath, nodeId, enabled) {
  if (typeof enabled !== "boolean") throw new ApiError(400, "nodes.invalid_enabled");
  const subscriptionId = await requireSubscriptionId(subscriptionPath);
  requireChanged(await dbRun(
    "UPDATE nodes SET enabled = ? WHERE id = ? AND subscription_id = ? AND source_excluded = 0 AND source_missing = 0",
    [enabled ? 1 : 0, nodeId, subscriptionId],
  ));
}

async function reorderNodes(subscriptionPath, orders) {
  if (!Array.isArray(orders) || !orders.length ||
      orders.some(item => !Number.isSafeInteger(item?.id) || item.id < 1 || !Number.isSafeInteger(item.order)) ||
      new Set(orders.map(item => item.id)).size !== orders.length)
    throw new ApiError(400, "nodes.invalid_orders");

  await withTransaction(async () => {
    const subscriptionId = await requireSubscriptionId(subscriptionPath);
    const { changes } = await NodeRepository.reorder(subscriptionId, orders);
    if (changes !== orders.length) throw new ApiError(409, "部分节点已变动，请刷新后重试");
  });
}

module.exports = {
  getNodes,
  createNode,
  updateNode,
  deleteNode,
  toggleNode,
  reorderNodes,
};
