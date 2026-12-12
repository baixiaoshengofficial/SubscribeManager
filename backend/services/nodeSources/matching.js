const { extractNodeName, setNodeName } = require("../../utils/validators/nodeParser");

function connectionKey(link) {
  return setNodeName(link, "_");
}

// Match unchanged links first, then one-to-one renames or parameter rotations.
// Ambiguous (same-name) rows never overwrite each other's local settings.
function matchNodes(incoming, existing, legacy = []) {
  const remaining = new Set(existing);
  const matches = new Map();
  function matchBy(remoteKey, localKey) {
    const keys = new Map();
    const counts = new Map();
    for (const old of remaining) {
      const key = localKey(old);
      keys.set(key, keys.has(key) ? null : old);
    }
    for (const node of incoming) {
      if (matches.has(node)) continue;
      const key = remoteKey(node);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const node of incoming) {
      if (matches.has(node)) continue;
      const key = remoteKey(node);
      const old = keys.get(key);
      if (old && counts.get(key) === 1) {
        matches.set(node, old);
        remaining.delete(old);
      }
    }
  }
  const baseline = (row) => row.upstream_link || row.original_link;
  matchBy((node) => node.link, baseline);
  matchBy((node) => connectionKey(node.link), (row) => connectionKey(baseline(row)));
  matchBy((node) => node.name, (row) => String(extractNodeName(baseline(row))).trim());
  const manual = new Map(legacy.map((row) => [row.original_link, row]));
  for (const node of incoming) {
    if (!matches.has(node) && manual.has(node.link)) {
      matches.set(node, manual.get(node.link));
      manual.delete(node.link);
    }
  }
  return { matches, remaining };
}

module.exports = { connectionKey, matchNodes };
