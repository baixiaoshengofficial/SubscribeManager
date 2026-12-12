const { surgePattern } = require("./detection");
const logger = require("../../logger");
const { getProtocolFactory } = require("../../../protocols/ProtocolFactory");

/**
 * 解析 Surge 格式
 * @param {string} content Surge 配置内容
 * @returns {Promise<Array<string>>} 节点链接列表
 */
async function parseSurgeNodes(content, report) {
  const nodes = [];
  const uniqueNodes = new Set();  // 使用 Set 去重
  const lines = content.split('\n');
  let inProxySection = false;
  let hasProxySection = false;

  logger.debug('Start parsing Surge nodes', { lines: lines.length });

  for (const line of lines) {
    const trimmed = line.trim();

    // 跳过空行和注释
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;

    // 检测是否进入 [Proxy] 区域
    if (trimmed === '[Proxy]') {
      inProxySection = true;
      hasProxySection = true;
      logger.debug('Entered Surge proxy section');
      continue;
    }

    // 检测是否离开 [Proxy] 区域
    if (trimmed.startsWith('[') && !trimmed.startsWith('[Proxy]')) {
      inProxySection = false;
      logger.debug('Left Surge proxy section');
      continue;
    }

    // 如果没有在 [Proxy] 区域，检查是否为 Surge 逗号格式
    if (!inProxySection && (hasProxySection || !surgePattern.test(trimmed))) continue;

    // Built-in policies inside [Proxy] do not describe an upstream node.
    if (/=\s*(direct|reject(?:-tinigif)?|reject-drop)(?:\s*(?:,|#|$))/i.test(trimmed)) continue;
    const node = convertSurgeNodeToUniversal(trimmed);
    if (node && !uniqueNodes.has(node)) {
      uniqueNodes.add(node);
      nodes.push(node);
    } else if (node) {
      logger.debug('Skipped duplicate Surge node');
    } else {
      report.incomplete = true;
      logger.debug('Failed to parse Surge line');
    }
  }

  report.empty = hasProxySection && nodes.length === 0 && !report.incomplete;
  logger.debug('Surge nodes parsed', { count: nodes.length });
  return nodes;
}

/**
 * 将 Surge 代理行转换为通用格式
 * @param {string} line Surge 代理行
 * @returns {string|null} 通用格式字符串
 */
function convertSurgeNodeToUniversal(line) {
  // 格式: Name = Type, Server, Port, ...
  const separator = line.indexOf("=");
  if (separator <= 0) return null;
  const name = line.slice(0, separator).trim();
  const params = line.slice(separator + 1).trim();
  const paramList = params.split(',').map(p => p.trim());

  const type = paramList[0]?.toLowerCase();
  const server = paramList[1];
  const port = paramList[2];

  if (!server || !port) return null;

  const scheme = type === "shadowsocks" ? "ss" : type;
  const protocol = getProtocolFactory().findProtocolByPrefix(scheme + "://");
  return protocol?.convertFromSurge?.(name, paramList) ?? null;
}

module.exports = { parseSurgeNodes };
