const { safeBase64Decode, safeDecodeURIComponent } = require("../helpers");
const logger = require("../logger");
const { detectSubscriptionFormat } = require("./subscriptionInput/detection");
const { parseClashNodes } = require("./subscriptionInput/clash");
const { parseSurgeNodes } = require("./subscriptionInput/surge");
const { parseShadowsocksNodes, parseUniversalNodes } = require("./subscriptionInput/nodeLists");

/**
 * 解析订阅内容，提取节点链接列表
 * @param {string} content 订阅内容
 * @returns {Promise<Array<string>>} 节点链接列表
 */
async function parseSubscriptionNodes(content, report = {}) {
  const format = detectSubscriptionFormat(content);
  logger.debug('Detected subscription format', { format, length: content.length });

  let decodedContent = content;

  // 尝试 Base64 解码（如果是通用格式且没有协议前缀）
  if (format === 'universal' && !content.includes('://')) {
    try {
      // 先尝试 URL 解码，处理双重编码情况
      const contentToDecode = safeDecodeURIComponent(content);
      decodedContent = safeBase64Decode(contentToDecode);
    } catch (e) {
      logger.debug('Base64 decode failed, using original content');
    }
  }

  switch (format) {
    case 'clash':
      return parseClashNodes(decodedContent, report);
    case 'surge':
      return parseSurgeNodes(decodedContent, report);
    case 'shadowsocks':
      return parseShadowsocksNodes(decodedContent, report);
    case 'universal':
      return parseUniversalNodes(decodedContent, report);
    default:
      return [];
  }
}

module.exports = { detectSubscriptionFormat, parseSubscriptionNodes };
