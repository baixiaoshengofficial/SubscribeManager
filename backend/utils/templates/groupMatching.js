const ApiError = require("../ApiError");

function validateNodeFilter(filter) {
  if (filter === undefined) return;
  if (!filter || typeof filter !== "object" || Array.isArray(filter))
    throw new ApiError(400, "节点筛选设置不正确");
  for (const field of ["include", "exclude", "protocols"]) {
    const values = filter[field];
    if (values === undefined) continue;
    if (!Array.isArray(values) || values.length > 30 ||
      values.some(value => typeof value !== "string" || !value.trim() || value.length > 100))
      throw new ApiError(400, "每项筛选最多填写 30 个条件，每个最多 100 字");
  }
}

function nodeProtocol(type) {
  const protocol = String(type || "").toLowerCase().replace(/:\/\/$/, "");
  if (protocol === "hy2") return "hysteria2";
  if (protocol === "socks") return "socks5";
  return protocol;
}

function compileMatcher(pattern, filter = {}) {
  const insensitive = pattern.startsWith("(?i)");
  const regex = new RegExp(insensitive ? pattern.slice(4) : pattern, insensitive ? "i" : "");
  const keywordList = values => (values || []).map(value => value.trim().toLowerCase());
  const include = keywordList(filter.include);
  const exclude = keywordList(filter.exclude);
  const protocols = (filter.protocols || []).map(nodeProtocol);
  return (node) => {
    if (node.enabled === 0 || node.source_missing || !regex.test(node.name)) return false;
    const name = node.name.toLowerCase();
    return (filter.include === undefined || include.some(word => name.includes(word))) &&
      !exclude.some(word => name.includes(word)) &&
      (!protocols.length || protocols.includes(nodeProtocol(node.type)));
  };
}

module.exports = { compileMatcher, validateNodeFilter };
