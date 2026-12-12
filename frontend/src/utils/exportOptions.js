import capabilities from "../../../config/output-formats.json";
import { protocolPrefix } from "./protocolMatrix";

export const exportFormats = capabilities.formats.filter(item => item.scope !== "legacy-conversion");
export const exportFormatGroups = [
  { name: "完整配置", formats: exportFormats.filter(item => item.scope === "workspace") },
  { name: "仅节点", formats: exportFormats.filter(item => item.scope === "nodes") },
];
export function restoreOutputFormat(formatKey) {
  return formatKey === "auto" || exportFormats.some(item => item.key === formatKey) ? formatKey : "auto";
}
export function outputContents(format) {
  if (format.scope === "workspace") return "节点、分流规则、代理链";
  if (format.key === "surge") return "仅导出 Surge 支持的节点";
  if (format.key === "shadowsocks") return "仅 SS 节点，由客户端管理分流和代理链";
  return "仅节点，由客户端管理分流和代理链";
}

export function formatUnavailableReason(format, nodes = []) {
  if (format.scope !== "nodes" || ["universal", "v2ray"].includes(format.key)) return "";
  const active = nodes.filter(node => node.enabled !== 0);
  const prefixes = active.map(protocolPrefix);
  if (format.key === "shadowsocks") return prefixes.includes("ss://") ? "" : "没有 SS 节点";
  return prefixes.some(prefix => format.protocols.includes(prefix)) ? "" : "没有兼容节点";
}
