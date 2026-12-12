const { withTransaction, NodeRepository } = require("../../utils/database/operations");
const { orderNodes } = require("../configuration/nodeOrdering");
const { sortableTests } = require("../configuration/nodeTestMethods");
const { readings } = require("../nodeLatencyService");
const { subscription, readWorkspace } = require("./queries");
const ApiError = require("../../utils/ApiError");
const fail = (message, status = 400) => { throw new ApiError(status, message); };

async function changeGroup(path, id, data = {}, remove = false) {
  return withTransaction(async (db) => {
    const sub = await subscription(path);
    if (!remove && (id === null || data.name !== undefined) &&
        (typeof data.name !== "string" || !data.name.trim() || data.name.length > 80))
      fail("请输入分组名称，最多 80 个字");
    if (id !== null) {
      if (!Number.isSafeInteger(id) || id < 1) fail("分组不存在", 404);
      const group = await db.get(
        "SELECT * FROM node_groups WHERE id = ? AND subscription_id = ?",
        [id, sub.id],
      );
      if (!group) fail("分组不存在", 404);
      if (remove) {
        if (group.is_default) fail("请先把其他分组设为默认分组");
        if (
          (
            await db.get(
              "SELECT COUNT(*) AS count FROM nodes WHERE group_id = ? AND source_excluded = 0 AND source_missing = 0",
              [id],
            )
          ).count
        )
          fail("请先移走分组中的节点");
        await db.run("UPDATE node_sources SET group_id = NULL, revision = revision + 1 WHERE group_id = ?", [id]);
        await db.run("UPDATE nodes SET group_id = (SELECT id FROM node_groups WHERE subscription_id = ? AND is_default = 1) WHERE group_id = ?", [sub.id, id]);
        await db.run("DELETE FROM node_groups WHERE id = ?", [id]);
      } else {
        if (data.is_default === true) {
          await db.run(
            "UPDATE node_groups SET is_default = 0 WHERE subscription_id = ?",
            [sub.id],
          );
          await db.run("UPDATE node_groups SET is_default = 1 WHERE id = ?", [
            id,
          ]);
        }
        if (data.name !== undefined) {
          await db.run("UPDATE node_groups SET name = ? WHERE id = ?", [
            data.name.trim(),
            id,
          ]);
        }
      }
    } else {
      await db.run(
        "INSERT INTO node_groups (subscription_id, name, position) VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM node_groups WHERE subscription_id = ?))",
        [sub.id, data.name.trim(), sub.id],
      );
    }
    return readWorkspace(path);
  });
}

function matchesIds(ids, rows) {
  return ids.length === rows.size && new Set(ids).size === rows.size && ids.every(id => rows.has(id));
}

async function saveLayout(path, { groups, nodes } = {}) {
  return withTransaction(async (db) => {
    const sub = await subscription(path);
    const groupRows = await db.all("SELECT id, position FROM node_groups WHERE subscription_id = ?", [sub.id]);
    const nodeRows = await db.all(
      "SELECT id, group_id, node_order FROM nodes WHERE subscription_id = ? AND source_excluded = 0 AND source_missing = 0",
      [sub.id],
    );
    const groupById = new Map(groupRows.map(group => [group.id, group]));
    const nodeById = new Map(nodeRows.map(node => [node.id, node]));
    if (!Array.isArray(groups) || !Array.isArray(nodes) ||
        !matchesIds(groups, groupById) || !matchesIds(nodes.map(node => node?.id), nodeById) ||
        nodes.some(node => !groupById.has(node.group_id)))
      fail("节点或分组已变动，请刷新后重试", 409);
    for (const [position, id] of groups.entries()) {
      if (groupById.get(id).position === position) continue;
      await db.run(
        "UPDATE node_groups SET position = ? WHERE id = ? AND subscription_id = ?",
        [position, id, sub.id],
      );
    }
    for (const [order, node] of nodes.entries()) {
      const current = nodeById.get(node.id);
      if (current.node_order === order && current.group_id === node.group_id) continue;
      await db.run(
        "UPDATE nodes SET group_id = ?, node_order = ? WHERE id = ? AND subscription_id = ?",
        [node.group_id, order, node.id, sub.id],
      );
    }
    return readWorkspace(path);
  });
}

async function sortNodes(path, options) {
  return withTransaction(async db => {
    const sub = await subscription(path);
    const nodes = await db.all(
      "SELECT id, name, created_at, group_id, source_id FROM nodes WHERE subscription_id = ? AND source_excluded = 0 AND source_missing = 0 ORDER BY node_order, id",
      [sub.id],
    );
    const state = options.by === "chain" && await db.get("SELECT settings FROM subscription_workspaces WHERE subscription_id = ?", [sub.id]);
    const latest = sortableTests.has(options.by) ? await readings(db, path, options.testerId) : [];
    const ordered = orderNodes(nodes, state ? JSON.parse(state.settings).chains : [], options, latest);
    if (ordered.some((node, index) => node.id !== nodes[index].id))
      await NodeRepository.reorder(sub.id, ordered.map((node, order) => ({ id: node.id, order })));
    return readWorkspace(path);
  });
}

function nodeSpeedReadings(path, testerId) {
  return withTransaction(db => readings(db, path, testerId));
}

async function batchNodes(path, { ids, action }) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 5000 ||
    ids.some((id) => !Number.isSafeInteger(id)) ||
    new Set(ids).size !== ids.length ||
    !["enable", "disable", "delete"].includes(action)
  )
    fail("请选择节点和有效的批量操作");
  return withTransaction(async (db) => {
    const sub = await subscription(path);
    const current = await db.all(
      "SELECT id FROM nodes WHERE subscription_id = ? AND source_excluded = 0 AND source_missing = 0",
      [sub.id],
    );
    const allowed = new Set(current.map((node) => node.id));
    if (ids.some((id) => !allowed.has(id)))
      fail("部分节点已变动，请刷新后重试", 409);
    for (let start = 0; start < ids.length; start += 400) {
      const chunk = ids.slice(start, start + 400);
      const placeholders = chunk.map(() => "?").join(",");
      if (action === "delete")
        await NodeRepository.remove(sub.id, chunk);
      else
        await db.run(
          `UPDATE nodes SET enabled = ? WHERE subscription_id = ? AND id IN (${placeholders})`,
          [action === "enable" ? 1 : 0, sub.id, ...chunk],
        );
    }
    return readWorkspace(path);
  });
}

module.exports = { changeGroup, saveLayout, sortNodes, nodeSpeedReadings, batchNodes };
