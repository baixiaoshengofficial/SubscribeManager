const yaml = require("js-yaml");
const { normalizeRule } = require("./ruleCompatibility");
const { fail, splitFields } = require("./sourceSyntax");

const ruleTypes = [
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "DOMAIN-WILDCARD",
  "DOMAIN-REGEX",
  "GEOSITE",
  "IP-CIDR",
  "IP-CIDR6",
  "IP-SUFFIX",
  "IP-ASN",
  "GEOIP",
  "SRC-GEOIP",
  "SRC-IP-ASN",
  "SRC-IP-CIDR",
  "SRC-IP-SUFFIX",
  "DST-PORT",
  "SRC-PORT",
  "IN-PORT",
  "IN-TYPE",
  "IN-USER",
  "IN-NAME",
  "PROCESS-PATH",
  "PROCESS-PATH-REGEX",
  "PROCESS-PATH-WILDCARD",
  "PROCESS-NAME",
  "PROCESS-NAME-REGEX",
  "PROCESS-NAME-WILDCARD",
  "UID",
  "NETWORK",
  "DSCP",
  "AND",
  "OR",
  "NOT",
  "MATCH",
];

function parseRule(line, target) {
  const fields = splitFields(line),
    type = fields.shift().toUpperCase(),
    options = [];
  if (type === "FINAL" || type === "MATCH") {
    if (fields.length) fail("兜底规则含未识别的参数：" + line);
    return { type: "MATCH", value: "", target, options, enabled: true };
  }
  const value = fields.shift();
  if (!value) fail("规则缺少匹配内容：" + line);
  for (const token of fields) {
    if (["no-resolve", "src"].includes(token)) options.push(token);
    else fail("规则含未映射参数或已有策略，需人工确认：" + line);
  }
  return normalizeRule({
    type,
    value,
    target,
    options,
    enabled: true,
    unsupported: !ruleTypes.includes(type),
  });
}
function parseRuleContent(
  body,
  target,
  { behavior = "classical", format = "text" } = {},
) {
  let lines;
  if (format === "yaml" || /^\s*payload\s*:/m.test(body)) {
    const doc = yaml.load(body, { schema: yaml.JSON_SCHEMA });
    if (doc && Object.hasOwn(doc, "payload") && doc.payload === null) return [];
    if (
      !doc ||
      !Array.isArray(doc.payload) ||
      doc.payload.some((v) => typeof v !== "string")
    )
      fail("规则 YAML 需包含字符串 payload 数组。");
    lines = doc.payload;
  } else lines = body.split(/\r?\n/);
  const rules = [];
  for (let line of lines) {
    line = line.replace(/^\uFEFF/, "").trim();
    if (!line || /^(#|;|\/\/)/.test(line)) continue;
    if (behavior === "domain") {
      const value = line
        .replace(/^\+\./, "")
        .replace(/^\*\./, "")
        .replace(/^\./, "");
      line =
        (line.startsWith("+.") || line.startsWith("*.") || line.startsWith(".")
          ? "DOMAIN-SUFFIX,"
          : "DOMAIN,") + value;
    } else if (behavior === "ipcidr")
      line = (line.includes(":") ? "IP-CIDR6," : "IP-CIDR,") + line;
    rules.push(parseRule(line, target));
  }
  return rules;
}

module.exports = { ruleTypes, parseRule, parseRuleContent };
