const logger = require("../../logger");
const { cleanNodeLink } = require("../../validators/nodeParser");
const SSProtocol = require("../../../protocols/SSProtocol");

/**
 * 解析 Shadowsocks JSON 格式
 * @param {string} content JSON 内容
 * @returns {Promise<Array<string>>} 节点链接列表
 */
async function parseShadowsocksNodes(content, report) {
  try {
    const config = JSON.parse(content);
    const servers = config.servers ?? config.proxies ?? config;
    if (!Array.isArray(servers)) {
      report.incomplete = true;
      return [];
    }
    report.empty = servers.length === 0;
    const nodes = [];
    const uniqueNodes = new Set();  // 使用 Set 去重

    for (const server of servers) {
      try {
        const ssProtocol = new SSProtocol();
        const node = ssProtocol.convertToFormat(server, 'universal');
        if (node && !uniqueNodes.has(node)) {
          uniqueNodes.add(node);
          nodes.push(node);
        } else if (!node) report.incomplete = true;
      } catch (e) {
        report.incomplete = true;
        logger.debug('Failed to parse Shadowsocks node', { message: e.message });
      }
    }

    return nodes;
  } catch (error) {
    report.incomplete = true;
    logger.debug('Failed to parse Shadowsocks JSON', { message: error.message });
    return [];
  }
}

/**
 * 解析通用格式（每行一个节点链接）
 * @param {string} content 订阅内容
 * @returns {Promise<Array<string>>} 节点链接列表
 */
async function parseUniversalNodes(content, report) {
  const nodes = [];
  const uniqueNodes = new Set();  // 使用 Set 去重
  const lines = content.split(/\r?\n/);

  logger.debug('Start parsing universal nodes', { lines: lines.length });

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith('#') || trimmedLine.startsWith('//')) continue;

    // 跳过不包含协议前缀的行（已经在 parseSubscriptionNodes 中完成 Base64 解码）
    if (!trimmedLine.includes('://')) {
      report.incomplete = true;
      logger.debug('Skipped invalid universal line without protocol');
      continue;
    }

    try {
      const nodeLink = cleanNodeLink(trimmedLine);

      // 检查是否重复
      if (uniqueNodes.has(nodeLink)) {
        logger.debug('Skipped duplicate universal node');
      } else {
        uniqueNodes.add(nodeLink);
        nodes.push(nodeLink);
      }
    } catch (error) {
      report.incomplete = true;
      logger.debug('Failed to parse universal node', { message: error.message });
    }
  }

  logger.debug('Universal nodes parsed', { lines: lines.length, valid: nodes.length, skipped: lines.length - nodes.length });
  return nodes;
}

module.exports = { parseShadowsocksNodes, parseUniversalNodes };
