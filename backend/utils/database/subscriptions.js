const { dbQuery, dbRun } = require("./connection");

class SubscriptionRepository {
  /**
   * 根据路径查找订阅
   * @param {string} path 订阅路径
   * @returns {Promise<Array>} 订阅信息
   */
  static async findByPath(path) {
    return await dbQuery(
      'SELECT * FROM subscriptions WHERE path = ?',
      [path]
    );
  }

  /**
   * 根据ID查找订阅
   * @param {number} id 订阅ID
   * @returns {Promise<Array>} 订阅信息
   */
  static async findById(id) {
    return await dbQuery(
      'SELECT * FROM subscriptions WHERE id = ?',
      [id]
    );
  }

  /**
   * 检查路径是否唯一
   * @param {string} path 订阅路径
   * @param {number} excludeId 排除的ID
   * @returns {Promise<boolean>} 是否唯一
   */
  static async isPathUnique(path, excludeId = null) {
    let sql = 'SELECT id FROM subscriptions WHERE path = ?';
    let params = [path];

    if (excludeId) {
      sql += ' AND id != ?';
      params.push(excludeId);
    }

    const existing = await dbQuery(sql, params);
    return existing.length === 0;
  }

  /**
   * 创建订阅
   * @param {Object} data 订阅数据
   * @returns {Promise<Object>} 创建结果
   */
  static async create(data) {
    const { name, path } = data;
    return await dbRun(
      'INSERT INTO subscriptions (name, path) VALUES (?, ?)',
      [name, path]
    );
  }

  /**
   * 更新订阅
   * @param {number} id 订阅ID
   * @param {Object} data 更新数据
   * @returns {Promise<Object>} 更新结果
   */
  static async update(id, data) {
    const { name, path } = data;
    return await dbRun(
      'UPDATE subscriptions SET name = ?, path = ? WHERE id = ?',
      [name, path, id]
    );
  }

  /**
   * 删除订阅
   * @param {number} id 订阅ID
   * @returns {Promise<Object>} 删除结果
   */
  static async delete(id) {
    return await dbRun(
      'DELETE FROM subscriptions WHERE id = ?',
      [id]
    );
  }

  /**
   * 获取所有订阅
   * @returns {Promise<Array>} 订阅列表
   */
  static async findAll() {
    return await dbQuery('SELECT * FROM subscriptions ORDER BY created_at DESC');
  }
}

module.exports = SubscriptionRepository;
