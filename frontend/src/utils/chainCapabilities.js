import capabilities from "../../../config/output-formats.json";
import { protocolPrefix } from "./protocolMatrix";

const chainProtocols = new Set(capabilities.formats.find(format => format.key === "mihomo").chainProtocols);
export function chainNodeReason(node) {
  if (node.source_missing) return "节点已删除";
  if (node.enabled === 0) return "节点已停用";
  return chainProtocols.has(protocolPrefix(node)) ? "" : "此协议暂不支持代理链";
}
export function chainNodeDisabled(node, selectedIds) {
  // Existing incompatible selections must remain removable.
  return Boolean(chainNodeReason(node)) && !selectedIds.includes(node.id);
}
