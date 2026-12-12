const { surgeParameters } = require("./surgeParameters");
const BaseProtocol = require("./BaseProtocol");
const {
  safeBase64Decode,
  safeDecodeURIComponent,
} = require("../utils/helpers");

class SOCKSProtocol extends BaseProtocol {
  constructor() {
    super({
      prefix: ["socks://", "socks5://"],
      defaults: {
        name: "未命名节点",
      },
      transformers: {
        name: (name) => (name ? decodeURIComponent(name) : "未命名节点"),
        port: (port) => parseInt(port),
        username: (username) => this.decodeAuthInfo(username),
        password: (password) =>
          password ? safeDecodeURIComponent(password) : "",
      },
    });
  }

  extractElements(nodeLink) {
    const url = new URL(nodeLink);
    if (!url.hostname || !url.port) return null;

    if (!url.password && url.username) {
      const combined = safeBase64Decode(safeDecodeURIComponent(url.username));
      const colon = combined.indexOf(":");
      if (colon > 0) {
        url.username = encodeURIComponent(combined.slice(0, colon));
        url.password = encodeURIComponent(combined.slice(colon + 1));
      }
    }
    return {
      name: url.hash ? url.hash.substring(1) : null,
      server: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port,
      username: url.username,
      password: url.password,
    };
  }

  // 认证信息解析
  decodeAuthInfo(encoded) {
    if (!encoded) return "";

    const decodedUsername = safeDecodeURIComponent(encoded);
    try {
      const decoded = safeBase64Decode(decodedUsername);
      if (decoded.includes(":")) {
        return decoded.split(":")[0];
      }
    } catch (e) {
      // 解码失败，返回原始值
    }
    return decodedUsername;
  }

  /**
   * 将节点转换为指定目标格式
   * @param {Object} node 节点对象
   * @param {string} targetFormat 目标格式 ('surge', 'shadowsocks', 'clash', 'universal')
   * @returns {string|Object|null} 转换后的内容
   */
  convertToFormat(node, targetFormat) {
    const format = targetFormat.toLowerCase();

    // 从 Clash YAML 转换为通用格式链接
    if (format === "universal" && node.server && node.port) {
      return this.convertFromClash(node);
    }

    if (format === "surge") {
      const parts = [`${node.name} = socks5`, node.server, node.port];

      if (node.username) parts.push(node.username);
      if (node.password) parts.push(node.password);

      return parts.join(", ");
    }

    if (format === "clash") {
      const clashNode = {
        name: node.name,
        type: "socks5",
        server: node.server,
        port: node.port,
      };

      if (node.username) clashNode.username = node.username;
      if (node.password) clashNode.password = node.password;

      return clashNode;
    }

    // SOCKS 不支持 shadowsocks 格式
    return null;
  }

  /**
   * 从 Clash YAML 节点转换为通用格式链接
   * @param {Object} proxy Clash 节点对象
   * @returns {string|null} 通用格式字符串
   */
  convertFromClash(proxy) {
    const { name, port, username, password } = proxy;
    const server = proxy.server.includes(":")
      ? `[${proxy.server.replace(/^\[|\]$/g, "")}]`
      : proxy.server;

    if (username && password) {
      const link = `socks://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${server}:${port}`;
      return name ? `${link}#${encodeURIComponent(name)}` : link;
    }

    const link = `socks://${server}:${port}`;
    return name ? `${link}#${encodeURIComponent(name)}` : link;
  }

  convertFromSurge(name, [, server, port, ...fields]) {
    const { values, positional } = surgeParameters(fields);
    const username = values.username ?? positional[0];
    const password = values.password ?? (username === fields[0] ? fields[1] : undefined);
    if (Boolean(username) !== Boolean(password)) return null;
    return this.convertFromClash({ name, server, port, username, password });
  }
}

module.exports = SOCKSProtocol;
