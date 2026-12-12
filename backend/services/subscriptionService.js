const { dbQuery, dbRun, withTransaction } = require("../utils/database/operations");
const { validateSubscriptionPath } = require("../utils/helpers");
const { extractNodeName, setNodeName } = require("../utils/validators/nodeParser");
const ApiError = require('../utils/ApiError');
const config = require('../config');

async function getSubscriptions() {
  return dbQuery(`
    SELECT
      s.id,
      s.path,
      s.name,
      s.subconvert_url,
      s.custom_template,
      s.use_default_template,
      COUNT(n.id) as nodeCount
    FROM subscriptions s
    LEFT JOIN nodes n ON s.id = n.subscription_id AND n.source_excluded = 0 AND n.source_missing = 0
    GROUP BY s.id
    ORDER BY s.id ASC
  `);
}

async function createSubscription(name, path) {
  if (!name || !validateSubscriptionPath(path)) {
    throw new ApiError(400, 'subscription.path_invalid');
  }

  // 检查路径是否已存在
  const existing = await dbQuery(
    'SELECT COUNT(*) as count FROM subscriptions WHERE path = ?',
    [path]
  );

  if (existing[0].count > 0) {
    throw new ApiError(400, 'subscription.path_used');
  }

  await dbRun(
    'INSERT INTO subscriptions (name, path, subconvert_url, custom_template) VALUES (?, ?, NULL, NULL)',
    [name, path]
  );
}

async function getSubscription(path) {
  const results = await dbQuery(
    'SELECT * FROM subscriptions WHERE path = ?',
    [path]
  );
  return results?.[0];
}

async function generateSubscriptionContent(path) {
  // 获取订阅信息
  const subscription = await getSubscription(path);
  if (!subscription) {
    return null;
  }

  // 获取订阅下的所有启用节点
  const nodes = await dbQuery(`
    SELECT original_link, name
    FROM nodes
    WHERE subscription_id = ?
      AND (enabled IS NULL OR enabled = 1)
      AND source_missing = 0 AND source_excluded = 0
    ORDER BY node_order ASC, id ASC
  `, [subscription.id]);

  // 生成订阅内容
  return {
    nodes: nodes.map(({ original_link, name }) =>
      name && name !== extractNodeName(original_link) ? setNodeName(original_link, name) : original_link
    ).join('\n'),
    config: {
      subconvertApi: subscription.subconvert_url,
      customTemplate: subscription.custom_template,
      useDefaultTemplate: subscription.use_default_template === 1  // 转换为布尔值
    }
  };
}

async function updateSubscription(oldPath, newName, newPath, subconvertUrl = null, customTemplate = null, useDefaultTemplate = null) {
  if (!newName) {
    throw new ApiError(400, 'subscription.name_required');
  }

  // 只有当路径被修改时，才验证新路径的有效性
  // 如果路径未改变，不进行验证（允许已存在的短路径订阅继续使用）
  if (newPath !== oldPath) {
    if (!validateSubscriptionPath(newPath)) {
      throw new ApiError(400, 'subscription.path_invalid');
    }

    // 检查新路径是否已存在
    const existing = await dbQuery(
      'SELECT COUNT(*) as count FROM subscriptions WHERE path = ?',
      [newPath]
    );

    if (existing[0].count > 0) {
      throw new ApiError(400, 'subscription.path_used');
    }
  }

  const useDefaultTemplateValue = useDefaultTemplate !== null
    ? (useDefaultTemplate ? 1 : 0)
    : null;

  await dbRun(
    'UPDATE subscriptions SET name = ?, path = ?, subconvert_url = ?, custom_template = ?, use_default_template = ? WHERE path = ?',
    [newName, newPath, subconvertUrl, customTemplate, useDefaultTemplateValue, oldPath]
  );
}

async function deleteSubscription(path) {
  await withTransaction(async (db) => {
    // 删除订阅下的节点
    await db.run(
      'DELETE FROM nodes WHERE subscription_id IN (SELECT id FROM subscriptions WHERE path = ?)',
      [path]
    );
    
    // 删除订阅
    await db.run(
      'DELETE FROM subscriptions WHERE path = ?',
      [path]
    );
  });
}

module.exports = {
  getSubscriptions,
  createSubscription,
  getSubscription,
  generateSubscriptionContent,
  updateSubscription,
  deleteSubscription
};
