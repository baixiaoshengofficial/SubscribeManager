const ApiError = require("../../utils/ApiError");
const { downloadMethods, sortableTests } = require("./nodeTestMethods");

const names = new Intl.Collator("zh-CN-u-co-pinyin", { numeric: true, sensitivity: "base", ignorePunctuation: true });

function compareAdded(left, right) {
  const a = left.created_at || "";
  const b = right.created_at || "";
  if (a !== b) return a < b ? -1 : 1;
  return left.id - right.id;
}

function chainPositions(chains) {
  const positions = new Map();
  for (const chain of chains) {
    if (!chain.enabled) continue;
    for (const stage of chain.stages) {
      for (const id of stage.nodeIds) {
        if (!positions.has(id)) positions.set(id, positions.size);
      }
    }
  }
  return positions;
}

function orderNodes(nodes, chains, { by, scope }, readings = []) {
  const scopes = new Map([
    ["flat", () => null],
    ["group", node => node.group_id],
    ["source", node => node.source_id ?? null],
  ]);
  const keyFor = scopes.get(scope);
  if (!keyFor) throw new ApiError(400, "请选择排序范围");

  const methods = new Map([
    ["name-asc", (left, right) => names.compare(left.name, right.name)],
    ["name-desc", (left, right) => names.compare(right.name, left.name)],
    ["added-asc", compareAdded],
    ["added-desc", (left, right) => compareAdded(right, left)],
  ]);
  let compare = methods.get(by);
  if (by === "chain") {
    const ranks = chainPositions(chains);
    if (!nodes.some(node => ranks.has(node.id))) throw new ApiError(400, "当前订阅没有参与已启用代理链的节点");
    const rank = node => ranks.get(node.id) ?? ranks.size;
    compare = (left, right) => rank(left) - rank(right);
  }
  const method = sortableTests.get(by);
  if (method) {
    const download = downloadMethods.has(method);
    const values = new Map(readings.filter(result => result.status === "ok" && result.method === method)
      .map(result => [result.nodeId, download ? -result.bytesPerSecond : result.ms]));
    if (!values.size) throw new ApiError(400, download ? "请先进行该模式的下载测速" : "请先检测节点延迟");
    const rank = node => values.get(node.id) ?? Number.MAX_VALUE;
    compare = (left, right) => rank(left) - rank(right);
  }
  if (!compare) throw new ApiError(400, "请选择排序方式");

  // Keep each group's or source's positions in the full order, even when interleaved.
  const buckets = new Map();
  nodes.forEach((node, index) => {
    const key = keyFor(node);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(index);
  });
  const ordered = [...nodes];
  for (const positions of buckets.values()) {
    const sorted = positions.map(index => nodes[index]).sort(compare);
    positions.forEach((index, i) => { ordered[index] = sorted[i]; });
  }
  return ordered;
}

module.exports = { orderNodes };
