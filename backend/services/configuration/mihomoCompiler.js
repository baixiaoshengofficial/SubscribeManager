const yaml = require("js-yaml");
const ApiError = require("../../utils/ApiError");
const { getProtocolFactory } = require("../../protocols/ProtocolFactory");
const {
  buildTemplatePlan,
  renderRule,
} = require("../../utils/templates/templatePlan");
const { publishedBaseConfig } = require("../../utils/templates/baseConfig");
const { buildProxyGraph } = require("./proxyGraph");
const { parseCustomRules } = require("./customRules");
const { outputFormat } = require("../outputFormats");
const { withAvailableSources } = require("./sourceAvailability");
const chainProtocols = new Set(outputFormat("mihomo").chainProtocols);
const fail = (message) => {
  throw new ApiError(400, message);
};

// Build from a complete snapshot. This function never downloads templates or rules.
function compileMihomo(input, options = {}) {
  const snapshot = withAvailableSources(input);
  const templatePlan = options.templatePlan ?? buildTemplatePlan(snapshot);
  if (templatePlan.issues.length)
    fail(
      templatePlan.issues.slice(0, 8).join("；") +
        (templatePlan.issues.length > 8
          ? `；另有 ${templatePlan.issues.length - 8} 项需处理`
          : ""),
    );
  const factory = getProtocolFactory();
  const {
    proxies: graphProxies,
    groups: graphGroups,
    destinations,
  } = buildProxyGraph(snapshot, {
    definitions: templatePlan.groups,
    clientName: "Mihomo",
    ...(options.nodeName ? { nodeName: options.nodeName } : {}),
    validateChainNode: (proxy, node) => {
      if (!chainProtocols.has(`${proxy.type}://`))
        fail(`节点“${node.name}”的 ${proxy.type} 协议暂不支持加入 Mihomo 代理链`);
    },
    mapNode:
      options.mapNode ||
      ((node) => {
        const parsed = factory.parseNode(node.original_link);
        return parsed && factory.convertNodeFormat(parsed, "clash");
      }),
  });
  const proxies = graphProxies.map(({ via, ...proxy }) =>
    via ? { ...proxy, "dialer-proxy": via } : proxy,
  );
  const sourceFormat = snapshot.localTemplate?.template?.importOrigin?.format;
  const timeoutScale = sourceFormat === "ini" || sourceFormat === "toml" ? 1000 : 1;
  const groups = graphGroups.map(
    ({ name, kind, algorithm, members, disableUdp, timeout, ...options }) => ({
      name,
      type: kind,
      proxies: members,
      ...options,
      ...(algorithm ? { strategy: algorithm } : {}),
      ...(disableUdp != null ? { "disable-udp": disableUdp } : {}),
      ...(timeout != null ? { timeout: timeout * timeoutScale } : {}),
    }),
  );
  const customRules = parseCustomRules(
    snapshot.settings.rules,
    new Set([
      "DIRECT",
      "REJECT",
      "代理选择",
      ...destinations,
      ...graphGroups.map((group) => group.name),
    ]),
  );
  const rules = [...customRules, ...templatePlan.rules.map(renderRule)];
  if (!snapshot.settings.templateId) {
    rules.push(
      "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
      "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
      "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
      "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
    );
  }
  if (!rules.at(-1)?.startsWith("MATCH,")) rules.push(`MATCH,${templatePlan.defaultPolicy}`);
  const config = {
    ...publishedBaseConfig(snapshot.localTemplate?.template?.baseConfig),
    "mixed-port": 7890,
    "allow-lan": false,
    mode: "rule",
    "log-level": "info",
    ipv6: false,
    proxies,
    "proxy-groups": groups,
    rules,
  };
  if (
    templatePlan.adaptedRules.some((rule) =>
      rule.replacement.value.includes("PROCESS-NAME"),
    )
  )
    config["find-process-mode"] = "strict";
  if (
    snapshot.localTemplate?.template?.baseConfig?.port &&
    !snapshot.localTemplate.template.baseConfig["mixed-port"]
  )
    delete config["mixed-port"];
  // The fallback selector is useful without a template or for PROXY targets.
  // A template with its own selectors should not gain an unrelated extra group.
  const hasTemplateSelector = templatePlan.groups.some(group => group.name === "代理选择");
  const refersToDefault = value => {
    if (typeof value === "string")
      return value === "代理选择" || /(?:,|#)代理选择(?:,|&|$)/.test(value);
    if (value && typeof value === "object")
      return Object.values(value).some(refersToDefault);
    return false;
  };
  const usesFallback =
    refersToDefault({ rules: config.rules, dns: config.dns }) ||
    groups.some(group => group.name !== "代理选择" && group.proxies.includes("代理选择")) ||
    graphProxies.some(proxy => proxy.via === "代理选择");
  if (!hasTemplateSelector && !usesFallback)
    config["proxy-groups"] = groups.filter(group => group.name !== "代理选择");
  return yaml.dump(config, { lineWidth: -1, noRefs: true });
}

module.exports = { compileMihomo };
