const ApiError = require("../ApiError");
const { getProtocolFactory } = require("../../protocols/ProtocolFactory");
const { extractNodeName, setNodeName, tryDecodeNodeContent, cleanNodeLink, getNodeType } = require("./nodeParser");

function validateSingleNode(link, name) {
  if (typeof link !== "string" || !link.trim())
    throw new ApiError(400, "nodes.content_required");
  if (/[\r\n]/.test(link))
    throw new ApiError(400, "请一次添加一个节点，批量节点请使用导入");
  if (
    name != null &&
    (typeof name !== "string" ||
      name.trim().length > 200 ||
      /[\r\n]/.test(name))
  )
    throw new ApiError(400, "节点名称最多 200 个字符，且不能包含换行");
}
function normalizeManualNode(content, name) {
  validateSingleNode(content, name);
  const link = tryDecodeNodeContent(cleanNodeLink(content));
  validateSingleNode(link);
  const customName = name?.trim();
  const originalLink = customName ? setNodeName(link, customName) : link;
  const nodeName = customName || String(extractNodeName(originalLink)).trim() || "未命名节点";
  validateSingleNode(originalLink, nodeName);
  const snell = /^(?:snell:\/\/|[^=]+=\s*snell\s*,)/i.test(originalLink);
  if (!snell && !getProtocolFactory().parseNode(originalLink))
    throw new ApiError(400, "nodes.unsupported_format");
  return { name: nodeName, originalLink, type: snell ? "snell" : getNodeType(originalLink) };
}

module.exports = { validateSingleNode, normalizeManualNode };
