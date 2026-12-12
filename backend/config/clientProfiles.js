// Legacy checker API. Keys are output formats, not application identities.
// These entries describe node serialization only, never client versions or chains.
const capabilities = require("../../config/output-formats.json");
const CLIENT_PROTOCOL_SUPPORT = Object.fromEntries(
  capabilities.formats.map((format) => [format.key, format.protocols]),
);

/**
 * 输出格式的节点协议检查器（保留旧 API 名称）
 */
class ProtocolSupportChecker {
  constructor() {
    this.supportConfig = CLIENT_PROTOCOL_SUPPORT;
  }

  /**
   * 检查客户端是否支持指定协议
   * @param {string} clientType 客户端类型
   * @param {string} protocol 协议前缀
   * @returns {boolean} 是否支持
   */
  supportsProtocol(clientType, protocol) {
    const supportedProtocols = this.supportConfig[clientType];
    if (!supportedProtocols) return false;

    return supportedProtocols.includes(protocol);
  }

  /**
   * 获取客户端支持的所有协议
   * @param {string} clientType 客户端类型
   * @returns {Array} 支持的协议列表
   */
  getSupportedProtocols(clientType) {
    return this.supportConfig[clientType] || [];
  }

  /**
   * 获取所有可用的客户端类型
   * @returns {Array} 客户端类型列表
   */
  getAvailableClients() {
    return Object.keys(this.supportConfig);
  }

  /**
   * 获取协议支持矩阵
   * @returns {Object} 协议支持矩阵
   */
  getProtocolMatrix() {
    const matrix = {};
    const allProtocols = new Set();

    // 收集所有协议
    Object.values(this.supportConfig).forEach((protocols) => {
      protocols.forEach((protocol) => allProtocols.add(protocol));
    });

    // 构建矩阵
    allProtocols.forEach((protocol) => {
      matrix[protocol] = {};
      Object.keys(this.supportConfig).forEach((clientType) => {
        matrix[protocol][clientType] = this.supportsProtocol(
          clientType,
          protocol,
        );
      });
    });

    return matrix;
  }
}

// 导出单例实例
const protocolSupportChecker = new ProtocolSupportChecker();

module.exports = {
  CLIENT_PROTOCOL_SUPPORT,
  ProtocolSupportChecker,
  protocolSupportChecker,
};
