const { dbQuery, dbRun, withTransaction } = require("./connection");

class NodeRepository {
  static async remove(subscriptionId, ids) {
    return withTransaction(async (db) => {
      const placeholders = ids.map(() => "?").join(",");
      const values = [subscriptionId, ...ids];
      const excluded = await db.run(
        `UPDATE nodes SET source_excluded = 1 WHERE subscription_id = ? AND id IN (${placeholders}) AND source_id IS NOT NULL AND source_excluded = 0 AND source_missing = 0`,
        values,
      );
      const removed = await db.run(
        `DELETE FROM nodes WHERE subscription_id = ? AND id IN (${placeholders}) AND source_id IS NULL AND source_excluded = 0 AND source_missing = 0`,
        values,
      );
      return { changes: excluded.changes + removed.changes };
    });
  }

  /**
   * 根据订阅路径获取节点
   * @param {string} subscriptionPath 订阅路径
   * @returns {Promise<Array>} 节点列表
   */
  static async findBySubscriptionPath(subscriptionPath) {
    return await dbQuery(`
      SELECT
        n.id,
        n.group_id,
        n.name,
        n.original_link,
        n.type,
        n.source_name,
        n.source_url,
        n.source_id,
        n.source_missing,
        n.node_order,
        n.enabled
      FROM nodes n
      JOIN subscriptions s ON n.subscription_id = s.id
      WHERE s.path = ?
        AND n.source_excluded = 0 AND n.source_missing = 0
      ORDER BY n.node_order ASC
    `, [subscriptionPath]);
  }

  /**
   * 创建节点
   * @param {Object} data 节点数据
   * @returns {Promise<Object>} 创建结果
   */
  static async create(data) {
    const { subscriptionId, name, originalLink, nodeOrder = 0, type, sourceName = null, sourceUrl = null, groupId = null, sourceId = null, upstreamLink = null } = data;
    return await dbRun(
      'INSERT INTO nodes (subscription_id, name, original_link, node_order, type, source_name, source_url, group_id, source_id, upstream_link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [subscriptionId, name, originalLink, nodeOrder, type, sourceName, sourceUrl, groupId, sourceId, upstreamLink, new Date().toISOString()]
    );
  }

  static async reorder(subscriptionId, orders) {
    return dbRun(
      `UPDATE nodes SET node_order = json_extract(entry.value, '$.order')
         FROM json_each(?) AS entry
        WHERE nodes.id = json_extract(entry.value, '$.id')
          AND nodes.subscription_id = ? AND nodes.source_excluded = 0 AND nodes.source_missing = 0`,
      [JSON.stringify(orders), subscriptionId],
    );
  }
}

module.exports = NodeRepository;
