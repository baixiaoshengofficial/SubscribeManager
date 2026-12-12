const { getDB } = require("../../database");
const { AsyncLocalStorage } = require('node:async_hooks');
const transactionContext = new AsyncLocalStorage();
let pending = Promise.resolve();

// All access through this module waits for a running transaction, including reads.
function serialized(callback) {
  if (transactionContext.getStore()) return callback();
  const result = pending.then(callback);
  pending = result.catch(() => {});
  return result;
}

/**
 * 数据库查询操作
 * @param {string} sql SQL语句
 * @param {Array} params 参数数组
 * @returns {Promise<Array>} 查询结果
 */
async function dbQuery(sql, params = []) {
  const db = getDB();
  return serialized(() => db.all(sql, params));
}

/**
 * 数据库执行操作
 * @param {string} sql SQL语句
 * @param {Array} params 参数数组
 * @returns {Promise<Object>} 执行结果
 */
async function dbRun(sql, params = []) {
  const db = getDB();
  return serialized(() => db.run(sql, params));
}

/**
 * 事务处理
 * @param {Function} callback 事务回调函数
 * @returns {Promise<void>}
 */
async function withTransaction(callback) {
  const db = getDB();
  if (transactionContext.getStore()) return callback(db);
  return serialized(() => transactionContext.run(true, async () => {
    await db.run('BEGIN TRANSACTION');
    try {
      const result = await callback(db);
      await db.run('COMMIT');
      return result;
    } catch (error) {
      await db.run('ROLLBACK');
      throw error;
    }
  }));
}

module.exports = { dbQuery, dbRun, withTransaction };
