const { surgeParameters } = require("./surgeParameters");
const BaseProtocol = require("./BaseProtocol");
const {
  safeBase64Decode,
  safeDecodeURIComponent,
} = require("../utils/helpers");

class SSProtocol extends BaseProtocol {
  constructor() {
    super({
      prefix: "ss://",
      defaults: {
        name: "未命名节点",
      },
      transformers: {
        name: (name) => (name ? decodeURIComponent(name) : "未命名节点"),
        port: (port) => parseInt(port),
      },
    });
  }

  extractElements(nodeLink) {
    const hash = nodeLink.indexOf("#");
    const name = hash < 0 ? null : nodeLink.slice(hash + 1);
    let authority = nodeLink.slice(5, hash < 0 ? undefined : hash);
    const queryIndex = authority.indexOf("?");
    const params = new URLSearchParams(
      queryIndex < 0 ? "" : authority.slice(queryIndex + 1),
    );
    authority = (
      queryIndex < 0 ? authority : authority.slice(0, queryIndex)
    ).replace(/\/$/, "");
    const packed = !authority.includes("@");
    if (packed) authority = safeBase64Decode(authority);
    const at = authority.lastIndexOf("@");
    if (at < 1) return null;
    let credentials = authority.slice(0, at);
    const plainCredentials = !packed && credentials.includes(":");
    if (!credentials.includes(":")) credentials = safeBase64Decode(credentials);
    credentials = credentials.replace(/^ss:/, "");
    const colon = credentials.indexOf(":");
    if (colon < 1) return null;
    const endpoint = new URL("tcp://" + authority.slice(at + 1));
    if (!endpoint.hostname || !endpoint.port) return null;
    const result = {
      name,
      server: endpoint.hostname.replace(/^\[|\]$/g, ""),
      port: endpoint.port,
      method: plainCredentials
        ? safeDecodeURIComponent(credentials.slice(0, colon))
        : credentials.slice(0, colon),
      password: plainCredentials
        ? safeDecodeURIComponent(credentials.slice(colon + 1))
        : credentials.slice(colon + 1),
    };
    if (params.has("plugin")) {
      const [plugin, ...options] = params.get("plugin").split(";");
      result.plugin = plugin === "obfs-local" ? "obfs" : plugin;
      result.pluginOpts = {};
      for (const option of options) {
        const equal = option.indexOf("=");
        const key = equal < 0 ? option : option.slice(0, equal);
        result.pluginOpts[
          key === "obfs" ? "mode" : key === "obfs-host" ? "host" : key
        ] = equal < 0 ? true : option.slice(equal + 1);
      }
      if (result.plugin === "v2ray-plugin")
        result.pluginOpts.mode ||= "websocket";
    }
    return result;
  }

  /**
   * 将节点转换为指定目标格式
   * @param {Object} node 节点对象
   * @param {string} targetFormat 目标格式 ('surge', 'shadowsocks', 'clash', 'universal')
   * @returns {string|Object|null} 转换后的内容
   */
  convertToFormat(node, targetFormat) {
    const format = targetFormat.toLowerCase();

    // 如果 node 是从 Clash YAML 解析的（有 server/port 等 Clash 字段），使用 convertFromClash
    if (format === "universal" && node.server && node.port && node.password) {
      return this.convertFromClash(node);
    }

    // Shadowsocks 协议支持 universal（原始 ss:// 链接）、surge、clash 三种格式
    if (format === "shadowsocks" || format === "universal")
      return this.convertFromClash(node);
    if (format === "surge") {
      return `${node.name} = ss, ${node.server}, ${node.port}, encrypt-method=${node.method}, password=${node.password}`;
    }

    if (format === "clash") {
      return {
        name: node.name,
        type: "ss",
        server: node.server,
        port: node.port,
        cipher: node.method,
        password: node.password,
        ...(node.plugin
          ? {
              plugin: node.plugin,
              "plugin-opts": node.pluginOpts || node["plugin-opts"] || {},
            }
          : {}),
      };
    }

    return null;
  }

  /**
   * 从 Clash YAML 节点转换为通用格式链接
   * @param {Object} proxy Clash 节点对象
   * @returns {string|null} 通用格式字符串
   */
  convertFromClash(proxy) {
    const { name, server, port, password } = proxy;
    const cipher = proxy.cipher || proxy.method || "aes-256-gcm";
    const auth = Buffer.from(`${cipher}:${password}`).toString("base64");
    const host = server.includes(":")
      ? `[${server.replace(/^\[|\]$/g, "")}]`
      : server;
    let link = `ss://${auth}@${host}:${port}`;
    if (proxy.plugin) {
      const options = proxy.pluginOpts || proxy["plugin-opts"] || {};
      const plugin = [
        proxy.plugin === "obfs" ? "obfs-local" : proxy.plugin,
        ...Object.entries(options).map(([key, value]) => {
          const option =
            proxy.plugin === "obfs"
              ? key === "mode"
                ? "obfs"
                : key === "host"
                  ? "obfs-host"
                  : key
              : key;
          return value === true ? option : `${option}=${value}`;
        }),
      ].join(";");
      link += "/?plugin=" + encodeURIComponent(plugin);
    }
    if (name) {
      link += `#${encodeURIComponent(name)}`;
    }
    return link;
  }

  /**
   * 从 Surge 逗号格式节点转换为通用格式链接
   * @param {string} name 节点名称
   * @param {Array<string>} params 逗号分隔的参数列表
   * @returns {string|null} 通用格式字符串
   */
  convertFromSurge(name, params) {
    const [, server, port, ...rest] = params;

    if (!server || !port) return null;

    // 格式: name = ss, server, port, cipher, password
    // 或: name = ss, server, port, encrypt-method=xxx, password=xxx

    const { values, positional } = surgeParameters(rest);
    const cipher = values["encrypt-method"] || values.cipher || positional[0];
    const password = values.password || (positional[0] === rest[0] ? rest[1] : undefined);
    if (!cipher || !password) {
      return null;
    }

    const proxyConfig = {
      name,
      server,
      port: parseInt(port),
      cipher,
      password,
    };

    return this.convertFromClash(proxyConfig);
  }

  /**
   * 从 Clash 逗号格式节点转换为通用格式链接
   * @param {string} name 节点名称
   * @param {Array<string>} parts 逗号分隔的参数列表
   * @returns {string|null} 通用格式字符串
   */
  convertFromClashComma(name, parts) {
    const proxyConfig = {
      name,
      server: parts[2],
      port: parts[3],
      cipher: parts[4],
      password: parts[5],
    };

    if (
      !proxyConfig.server ||
      !proxyConfig.port ||
      !proxyConfig.cipher ||
      !proxyConfig.password
    ) {
      return null;
    }

    return this.convertFromClash(proxyConfig);
  }
}

module.exports = SSProtocol;
