const YAML = require("js-yaml");
const logger = require("../../logger");
const { yamlProxyList } = require("./detection");
const VLESSProtocol = require("../../../protocols/VLESSProtocol");
const TrojanProtocol = require("../../../protocols/TrojanProtocol");
const VMessProtocol = require("../../../protocols/VMessProtocol");
const SSProtocol = require("../../../protocols/SSProtocol");
const Hysteria2Protocol = require("../../../protocols/Hysteria2Protocol");
const TUICProtocol = require("../../../protocols/TUICProtocol");
const SOCKSProtocol = require("../../../protocols/SOCKSProtocol");
const AnyTLSProtocol = require("../../../protocols/AnyTLSProtocol");

/**
 * 解析 Clash YAML 格式
 * @param {string} content YAML 内容
 * @returns {Promise<Array<string>>} 节点链接列表
 */
async function parseClashNodes(content, report) {
  const nodes = [];
  const uniqueNodes = new Set();  // 使用 Set 去重
  const lines = content.split('\n');

  // 首先尝试作为 YAML 解析
  if (yamlProxyList.test(content) || content.includes('proxy-groups:')) {
    try {
      const config = YAML.load(content);
      logger.debug('Clash YAML parsed');

      // 支持 proxies 和 Proxy 两种键名
      const proxies = config?.proxies ?? config?.Proxy;
      if (!Array.isArray(proxies)) {
        report.incomplete = true;
        return nodes;
      }
      report.empty = proxies.length === 0;
      logger.debug('Clash YAML proxies found', { count: proxies.length });

      for (const proxy of proxies) {
        try {
          const nodeLink = convertClashNodeToUniversal(proxy);
          if (nodeLink && !uniqueNodes.has(nodeLink)) {
            uniqueNodes.add(nodeLink);
            nodes.push(nodeLink);
          } else if (!nodeLink) report.incomplete = true;
        } catch (e) {
          report.incomplete = true;
          logger.debug('Failed to parse Clash node', { message: e.message });
        }
      }

      logger.debug('Clash nodes converted', { count: nodes.length });
      return nodes;
    } catch (error) {
      report.incomplete = true;
      logger.debug('Failed to parse Clash YAML', { message: error.message });
    }
  }

  // 解析 Clash 逗号格式: Name, Type, Server, Port, ...
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;

    const parts = trimmed.split(',').map(p => p.trim());
    if (parts.length < 3) {
      report.incomplete = true;
      continue;
    }

    const name = parts[0];
    const type = parts[1]?.toLowerCase();
    const server = parts[2];
    const port = parts[3];

    if (!server || !port) {
      report.incomplete = true;
      continue;
    }

    try {
      const nodeLink = convertClashCommaNodeToUniversal(name, type, parts);
      if (nodeLink && !uniqueNodes.has(nodeLink)) {
        uniqueNodes.add(nodeLink);
        nodes.push(nodeLink);
      } else if (!nodeLink) report.incomplete = true;
    } catch (e) {
      report.incomplete = true;
      logger.debug('Failed to parse Clash comma node', { message: e.message });
    }
  }

  logger.debug('Clash nodes parsed', { count: nodes.length });
  return nodes;
}

/**
 * 将 Clash 节点对象转换为通用格式字符串
 * @param {Object} proxy Clash 节点对象
 * @returns {string|null} 通用格式字符串
 */

/**
 * 将 Clash 逗号格式行转换为通用格式
 * @param {string} name 节点名称
 * @param {string} type 节点类型
 * @param {Array<string>} parts 逗号分隔的参数
 * @returns {string|null} 通用格式字符串
 */
function convertClashCommaNodeToUniversal(name, type, parts) {
  const protocolMap = {
    'ss': SSProtocol,
    'shadowsocks': SSProtocol,
    'vmess': VMessProtocol,
    'vless': VLESSProtocol,
    'trojan': TrojanProtocol,
    'hysteria2': Hysteria2Protocol,
    'hy2': Hysteria2Protocol
  };

  const ProtocolClass = protocolMap[type.toLowerCase()];
  if (!ProtocolClass) {
    return null;
  }

  const protocol = new ProtocolClass();
  return protocol.convertFromClashComma(name, parts);
}

function convertClashNodeToUniversal(proxy) {
  if (!proxy || !proxy.type) return null;

  const { type } = proxy;
  const protocolMap = {
    'ss': SSProtocol,
    'shadowsocks': SSProtocol,
    'vmess': VMessProtocol,
    'vless': VLESSProtocol,
    'trojan': TrojanProtocol,
    'hysteria2': Hysteria2Protocol,
    'hy2': Hysteria2Protocol,
    'tuic': TUICProtocol,
    'socks': SOCKSProtocol,
    'socks5': SOCKSProtocol,
    'anytls': AnyTLSProtocol
  };

  const ProtocolClass = protocolMap[type.toLowerCase()];
  if (!ProtocolClass) {
    logger.debug('Unsupported Clash node type', { type });
    return null;
  }

  const protocol = new ProtocolClass();
  return protocol.convertToFormat(proxy, 'universal');
}

module.exports = { parseClashNodes };
