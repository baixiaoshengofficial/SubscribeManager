/**
 * 简化的 YAML 生成器，专门用于 Clash 配置
 */

const yaml = require("js-yaml");
const {
  compileDefaultProfile,
} = require("../../services/configuration/defaultProfile");

/**
 * 使用自定义模板生成 Clash 配置
 * @param {Array} proxies 代理节点数组
 * @param {string} template 模板内容
 * @returns {string} Clash 配置文件内容
 */
function generateConfigWithTemplate(proxies, template) {
  // 生成节点配置
  const proxyConfigs = proxies.map((proxy) => generateProxyConfig(proxy));

  // 先标准化模板中的键名为小写格式（Clash Meta / ClashX 推荐格式）
  let config = template
    .replace(/^Proxy\b/gm, "proxies")
    .replace(/^Proxy Group\b/gm, "proxy-groups")
    .replace(/^Rule\b/gm, "rules");

  // 替换模板中的占位符
  config = config.replace(/{{proxies}}/g, proxyConfigs.join("\n"));
  const proxyNames = proxies.map((p) => p.name);
  config = config.replace(
    /{{proxy_names}}/g,
    JSON.stringify(["DIRECT", ...proxyNames]),
  );
  config = config.replace(
    /{{proxy_names_comma}}/g,
    proxyNames.map((name) => `"${name}"`).join(", "),
  );

  return config;
}

/**
 * 生成 Clash 配置文件
 * @param {Array} proxies 代理节点数组
 * @param {string} customTemplate 自定义模板内容（可选）
 * @returns {Promise<string>} Clash 配置文件内容
 */
async function generateConfig(proxies, customTemplate = null) {
  // 如果有自定义模板，使用自定义模板
  if (customTemplate && customTemplate.trim()) {
    return generateConfigWithTemplate(proxies, customTemplate);
  }

  // 直接使用默认模板
  return await generateDefaultConfig(proxies);
}

/**
 * 生成简单的 Clash 配置（用于传给 Subconvert API）
 * @param {Array} proxies 代理节点数组
 * @returns {string} Clash 配置文件内容
 */
function generateSimpleConfig(proxies) {
  return yaml.dump(
    {
      mode: "rule",
      "mixed-port": 7890,
      "allow-lan": false,
      "log-level": "info",
      proxies,
      "proxy-groups": [
        {
          name: "节点选择",
          type: "select",
          proxies: proxies.length
            ? proxies.map((proxy) => proxy.name)
            : ["DIRECT"],
        },
      ],
      rules: ["MATCH,节点选择"],
    },
    { noRefs: true, lineWidth: -1 },
  );
}

/**
 * 生成完整的 Clash 配置（展开 rule-providers 为实际规则）
 * @param {Array} proxies 代理节点数组
 * @returns {Promise<string>} Clash 配置文件内容
 */
async function generateDefaultConfig(proxies) {
  return proxies.length
    ? compileDefaultProfile(proxies)
    : generateSimpleConfig([]);
}

function generateProxyConfig(proxy) {
  const dumped = yaml
    .dump([proxy], {
      noRefs: true,
      lineWidth: -1,
      quotingType: '"',
    })
    .trimEnd();

  return (
    dumped
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n") + "\n"
  );
}

/**
 * 生成空的 Clash 配置
 * @param {string} customTemplate 自定义模板内容（可选）
 * @returns {Promise<string>} 空的 Clash 配置文件
 */
async function generateEmptyConfig(customTemplate = null) {
  return await generateConfig([], customTemplate);
}

module.exports = {
  generateConfig,
  generateSimpleConfig,
  generateDefaultConfig,
  generateEmptyConfig,
  generateProxyConfig,
};
