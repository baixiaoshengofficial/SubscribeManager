const { dbQuery, withTransaction } = require("../utils/database/operations");
const ApiError = require("../utils/ApiError");
const { resolveUrl, storedSourceAddress, importAddresses, normalizeImportUrls, resolveImportSources } = require("./nodeSources/address");
const { destination } = require("./nodeGroups");
const { readFeed } = require("./nodeSources/feed");
const { listNodeSources, subscriptionByPath, applyFeed, removeSource, restoreExcluded } = require("./nodeSources/storage");

async function importNodes(path, input, { groupId } = {}) {
  const addresses = importAddresses(input);
  const sources = resolveImportSources([...addresses.keys()]);
  const sub = await subscriptionByPath(path);
  await withTransaction((db) => destination(db, sub.id, groupId));
  const result = {
    importedCount: 0, updatedCount: 0, skippedCount: 0, removedCount: 0, failedCount: 0,
    sourceCount: sources.length, failedSourceCount: 0, failures: [],
  };
  const process = async (source) => {
    try {
      const [exact] = await dbQuery("SELECT * FROM node_sources WHERE subscription_id = ? AND import_url = ?", [sub.id, source.url]);
      const [legacy] = !exact && sources.filter((item) => item.sourceUrl === source.sourceUrl).length === 1
        ? await dbQuery("SELECT * FROM node_sources WHERE subscription_id = ? AND legacy_key = ? AND import_url IS NULL", [sub.id, source.sourceUrl])
        : [];
      const feed = await readFeed(source.url, { allowEmpty: Boolean(exact) });
      const counts = await applyFeed(sub, source, exact || legacy, feed, {
        groupId: exact ? undefined : groupId,
        importing: true,
        adoptManual: !exact && !legacy,
        ...(legacy ? { name: source.sourceName } : {}),
      });
      for (const [key, value] of Object.entries(counts)) result[key] += value;
    } catch (error) {
      if (sources.length === 1 || !(error instanceof ApiError)) throw error;
      result.failedSourceCount++;
      result.failures.push({ index: addresses.get(source.url), key: error.message, params: error.params });
    }
  };
  for (let start = 0; start < sources.length; start += 4) {
    const outcomes = await Promise.allSettled(sources.slice(start, start + 4).map(process));
    const failure = outcomes.find((item) => item.status === "rejected");
    if (failure) throw failure.reason;
  }
  const [{ count }] = await dbQuery("SELECT COUNT(*) AS count FROM nodes WHERE subscription_id = ? AND source_excluded = 0 AND source_missing = 0", [sub.id]);
  return { ...result, failures: result.failures.sort((a, b) => a.index - b.index), totalAfterImport: count };
}

async function updateSource(path, id, options = {}) {
  const sub = await subscriptionByPath(path);
  const [before] = await dbQuery("SELECT * FROM node_sources WHERE id = ? AND subscription_id = ?", [id, sub.id]);
  if (!before) throw new ApiError(404, "订阅来源不存在");
  const { revision, groupId } = options;
  if (revision !== before.revision) throw new ApiError(409, "来源已更新，请刷新后重试");
  const name = typeof options.name === "string" ? options.name.trim() : undefined;
  if (name !== undefined && (!name || name.length > 80 || /[\r\n]/.test(name)))
    throw new ApiError(400, "请输入来源名称，最多 80 个字");
  const address = (typeof options.url === "string" && options.url.trim()) || storedSourceAddress(before);
  if (!address) throw new ApiError(400, "请在「编辑来源」中填写订阅地址");
  const [source] = resolveImportSources([resolveUrl(address)]);
  if (source.url !== before.import_url) {
    const [taken] = await dbQuery(
      "SELECT id FROM node_sources WHERE subscription_id = ? AND import_url = ? AND id <> ?",
      [sub.id, source.url, before.id],
    );
    if (taken) throw new ApiError(409, "这个订阅地址已作为其他来源导入");
  }
  const feed = await readFeed(source.url, { allowEmpty: source.url === before.import_url });
  return applyFeed(sub, source, before, feed, { groupId, name, importing: !before.import_url });
}

module.exports = { importNodes, normalizeImportUrls, resolveImportSources, updateSource, removeSource, restoreExcluded, listNodeSources };
