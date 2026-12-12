const { dbQuery, withTransaction, NodeRepository } = require("../../utils/database/operations");
const { extractNodeName, setNodeName } = require("../../utils/validators/nodeParser");
const ApiError = require("../../utils/ApiError");
const { storedSourceAddress } = require("./address");
const { destination } = require("../nodeGroups");
const { connectionKey, matchNodes } = require("./matching");

async function listNodeSources(db, subscriptionId) {
  const rows = await db.all(
    `SELECT s.id, s.name, s.group_id, s.import_url, s.legacy_key, s.updated_at,
        s.revision, SUM(CASE WHEN n.source_excluded = 1 AND n.source_missing = 0 THEN 1 ELSE 0 END) AS excludedCount
       FROM node_sources s LEFT JOIN nodes n ON n.source_id = s.id
       WHERE s.subscription_id = ? GROUP BY s.id ORDER BY s.id`,
    [subscriptionId],
  );
  return rows.map(({ import_url, legacy_key, ...summary }) => ({
    ...summary, connected: Number(Boolean(storedSourceAddress({ import_url, legacy_key }))),
  }));
}

async function subscriptionByPath(path) {
  const [sub] = await dbQuery("SELECT id, path FROM subscriptions WHERE path = ?", [path]);
  if (!sub) throw new ApiError(404, "订阅不存在");
  return sub;
}

async function applyFeed(sub, source, before, feed, { groupId, name, importing = false, adoptManual = false } = {}) {
  return withTransaction(async (db) => {
    const currentSubscription = await db.get("SELECT id FROM subscriptions WHERE path = ?", [sub.path]);
    if (currentSubscription?.id !== sub.id) throw new ApiError(409, "订阅已变动，请刷新后重试");
    const current = before && await db.get("SELECT * FROM node_sources WHERE id = ? AND subscription_id = ?", [before.id, sub.id]);
    const collision = await db.get("SELECT id FROM node_sources WHERE subscription_id = ? AND import_url = ?", [sub.id, source.url]);
    if (before && (!current || current.revision !== before.revision))
      throw new ApiError(409, "来源已更新，请刷新后重试");
    if (collision && collision.id !== current?.id)
      throw new ApiError(409, "该地址已导入，请在「按来源」中更新");

    const target = await destination(db, sub.id, groupId ?? current?.group_id, groupId == null);
    let id = current?.id;
    let label = name || current?.name || source.sourceName;
    if (!id) {
      const labels = new Set((await db.all("SELECT name FROM node_sources WHERE subscription_id = ?", [sub.id])).map((row) => row.name));
      for (let suffix = 2; labels.has(label); suffix++) label = `${source.sourceName} · ${suffix}`;
      id = (await db.run(
        "INSERT INTO node_sources (subscription_id, name, import_url, group_id) VALUES (?, ?, ?, ?)",
        [sub.id, label, source.url, target],
      )).lastID;
    }
    const existing = await db.all("SELECT * FROM nodes WHERE source_id = ? ORDER BY node_order, id", [id]);
    const manual = adoptManual
      ? await db.all("SELECT * FROM nodes WHERE subscription_id = ? AND source_id IS NULL AND source_name IS NULL AND source_url IS NULL ORDER BY node_order, id", [sub.id])
      : [];
    const { matches, remaining } = matchNodes(feed.nodes, existing, manual);
    const result = { importedCount: 0, updatedCount: 0, skippedCount: 0, removedCount: 0, failedCount: feed.failedCount };
    let { next } = await db.get("SELECT COALESCE(MAX(node_order), -1) + 1 AS next FROM nodes WHERE subscription_id = ?", [sub.id]);
    for (const node of feed.nodes) {
      const old = matches.get(node);
      if (!old) {
        await NodeRepository.create({
          subscriptionId: sub.id, name: node.name, originalLink: node.link, type: node.type,
          groupId: target, nodeOrder: next++, sourceName: label, sourceId: id, upstreamLink: node.link,
        });
        result.importedCount++;
        continue;
      }
      const baseline = old.upstream_link || old.original_link;
      const upstreamChanged = baseline !== node.link;
      const renamedLocally =
        old.name !== String(extractNodeName(baseline)).trim() ||
        (current && !current.import_url && old.name !== node.name && connectionKey(baseline) === connectionKey(node.link));
      const nextName = renamedLocally ? old.name : node.name;
      // A local alias survives a refresh. Connection parameters are owned by the
      // feed whenever it publishes a changed link.
      const nextLink = upstreamChanged
        ? renamedLocally ? setNodeName(node.link, nextName) : node.link
        : old.original_link;
      if (upstreamChanged || old.source_missing || old.source_id !== id || old.source_name !== label) {
        await db.run(`UPDATE nodes SET name = ?, original_link = ?, type = ?, source_id = ?,
          upstream_link = ?, source_name = ?, source_url = NULL, source_missing = 0 WHERE id = ?`,
          [nextName, nextLink, upstreamChanged ? node.type : old.type ?? node.type, id, node.link, label, old.id]);
        if (!old.source_excluded) result.updatedCount++;
      } else if (!old.source_excluded) result.skippedCount++;
    }
    // A partial parse can add or update known nodes but cannot prove that an
    // unmatched row has disappeared. The first legacy reconnect is conservative
    // too, because multiple old links could share the same display address.
    if (feed.complete && (!importing || current?.import_url)) {
      const removed = [...remaining].filter(node => !node.source_missing);
      if (removed.length) {
        const ids = JSON.stringify(removed.map(node => node.id));
        await db.run("UPDATE nodes SET source_missing = 1 WHERE source_id = ? AND id IN (SELECT value FROM json_each(?))", [id, ids]);
        await db.run("DELETE FROM node_speed_results WHERE node_id IN (SELECT value FROM json_each(?))", [ids]);
        result.removedCount = removed.filter(node => !node.source_excluded).length;
      }
    }
    if (current && label !== current.name)
      await db.run("UPDATE nodes SET source_name = ? WHERE source_id = ? AND source_name IS NOT ?", [label, id, label]);
    await db.run(`UPDATE node_sources SET name = ?, import_url = ?, group_id = ?,
      updated_at = ?, revision = revision + 1 WHERE id = ?`, [label, source.url, target, new Date().toISOString(), id]);
    return result;
  });
}

async function removeSource(path, id) {
  return withTransaction(async (db) => {
    const sub = await subscriptionByPath(path);
    const result = await db.run("DELETE FROM node_sources WHERE id = ? AND subscription_id = ?", [id, sub.id]);
    if (!result.changes) throw new ApiError(404, "订阅来源不存在");
    // Keep the current nodes as independent entries. Previously excluded nodes
    // stay hidden so old references can still be recognized as unavailable.
    await db.run(`UPDATE nodes SET source_id = NULL, upstream_link = NULL, source_name = NULL, source_url = NULL,
      source_excluded = CASE WHEN source_missing = 1 THEN 1 ELSE source_excluded END, source_missing = 0
      WHERE source_id = ? AND subscription_id = ?`, [id, sub.id]);
  });
}

async function restoreExcluded(path, id) {
  return withTransaction(async (db) => {
    const sub = await subscriptionByPath(path);
    const source = await db.get("SELECT id FROM node_sources WHERE id = ? AND subscription_id = ?", [id, sub.id]);
    if (!source) throw new ApiError(404, "订阅来源不存在");
    await db.run("UPDATE nodes SET source_excluded = 0 WHERE source_id = ? AND source_excluded = 1 AND source_missing = 0", [source.id]);
  });
}

module.exports = { listNodeSources, subscriptionByPath, applyFeed, removeSource, restoreExcluded };
