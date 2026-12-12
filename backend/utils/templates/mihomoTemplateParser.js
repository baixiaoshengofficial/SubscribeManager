const yaml = require("js-yaml");

const options = new Set([
  "name", "type", "proxies", "include-all", "include-all-proxies",
  "include-all-providers", "filter", "url", "interval",
  "tolerance", "strategy", "timeout", "lazy", "disable-udp", "dialer-proxy-group",
]);
const providerMirror = /^https:\/\/testingcf\.jsdelivr\.net\/gh\/iluobei\/Custom_OpenClash_Rules@main\//;
const providerRoot = "https://raw.githubusercontent.com/iluobei/Custom_OpenClash_Rules/main/";

function parseMihomoTemplate(text, splitFields) {
  const document = yaml.load(text, { schema: yaml.JSON_SCHEMA });
  if (!Array.isArray(document?.["proxy-groups"]) || !Array.isArray(document.rules))
    throw new Error("V3 模板需要包含 proxy-groups 和 rules。");
  if (document.proxies?.length || document["proxy-providers"])
    throw new Error("请导入不包含固定节点或代理来源的 V3 模板。");

  const { "proxy-groups": definitions, "rule-providers": providers, rules, proxies, ...base } = document;
  for (const group of definitions) {
    if (!group || Object.keys(group).some(key => !options.has(key)) ||
        (group.proxies && (!Array.isArray(group.proxies) || group.proxies.some(value => typeof value !== "string"))))
      throw new Error("V3 模板包含暂不支持的策略组设置。");
  }
  // V3 relay pairs are replaced by the subscription's own proxy chains.
  const relayGroups = new Set(definitions
    .filter(group => group["dialer-proxy-group"])
    .flatMap(group => [group.name, group["dialer-proxy-group"]]));
  const groups = definitions.filter(group => !relayGroups.has(group.name)).map(group => {
    const members = group.proxies || [];
    const selectors = members
      .filter(member => !relayGroups.has(member) && member !== "__PROXY_PROVIDERS__")
      .map(member => member === "__PROXY_NODES__" ? group.filter || ".*" : "[]" + member);
    if ((group["include-all"] || group["include-all-proxies"]) && !members.includes("__PROXY_NODES__"))
      selectors.push(group.filter || ".*");
    const result = {
      name: group.name, type: group.type, selectors,
      interval: group.interval ?? 300,
    };
    for (const key of ["url", "tolerance", "strategy", "timeout", "lazy"])
      if (group[key] != null) result[key] = group[key];
    if (group["disable-udp"] != null) result.disable_udp = group["disable-udp"];
    return result;
  });
  const entries = rules.map(rule => {
    const [type, value, group, ...flags] = splitFields(rule);
    if (type === "MATCH" && value && !group) return { source: "[]MATCH", group: value };
    if (!type || !value || !group) throw new Error("V3 模板规则缺少匹配内容或去向。");
    if (type === "RULE-SET") {
      if (flags.length) throw new Error("RULE-SET 包含暂不能完整转换的参数：" + rule);
      return { source: "[]RULE-SET," + value, group };
    }
    return { source: "[]" + [type, value, ...flags].join(","), group };
  });
  base["rule-providers"] = Object.fromEntries(Object.entries(providers || {})
    .map(([name, provider]) => [name, {
      ...provider,
      ...(provider.url ? { url: provider.url.replace(providerMirror, providerRoot) } : {}),
    }]));
  if (base.dns && !base.dns["enhanced-mode"]) base.dns["enhanced-mode"] = "redir-host";
  if (base.dns && groups.some(group => group.name === "🚀 手动选择") &&
      !groups.some(group => group.name === "🚀 节点选择")) {
    // The upstream Redir Host file names its main selector differently in DNS.
    for (const key of ["default-nameserver", "nameserver"])
      if (Array.isArray(base.dns[key]))
        base.dns[key] = base.dns[key].map(value =>
          typeof value === "string" ? value.replace(/#🚀 节点选择(?=&|$)/, "#🚀 手动选择") : value);
  }
  return { base, groups, entries, settings: {}, unmapped: [] };
}

module.exports = { parseMihomoTemplate };
