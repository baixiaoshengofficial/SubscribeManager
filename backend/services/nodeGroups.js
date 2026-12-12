const ApiError = require("../utils/ApiError");

async function destination(db, subscriptionId, groupId, fallback = false) {
  if (groupId != null) {
    const group = await db.get("SELECT id FROM node_groups WHERE subscription_id = ? AND id = ?", [subscriptionId, groupId]);
    if (group) return group.id;
    if (!fallback) throw new ApiError(400, "请选择当前订阅中的分组");
  }
  const group = await db.get("SELECT id FROM node_groups WHERE subscription_id = ? AND is_default = 1", [subscriptionId]);
  if (!group) throw new ApiError(409, "订阅缺少默认分组");
  return group.id;
}

module.exports = { destination };
