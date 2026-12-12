const net = require("node:net");
const yaml = require("js-yaml");
const { splitFields } = require("./sourceSyntax");
const { ruleDestination } = require("./ruleDestination");
function condition(type, value, facts, options = []) {
  const host = facts.host,
    test = String(value || "").toLowerCase(),
    isIp = net.isIP(host);
  if (type === "MATCH") return true;
  if (type === "DOMAIN") return !isIp && host === test;
  if (type === "DOMAIN-SUFFIX")
    return !isIp && (host === test || host.endsWith("." + test));
  if (type === "DOMAIN-KEYWORD") return !isIp && host.includes(test);
  if (type === "DOMAIN-WILDCARD")
    return (
      !isIp &&
      new RegExp(
        "^" +
          test
            .split("*")
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join(".*") +
          "$",
      ).test(host)
    );
  if (type === "IP-CIDR" || type === "IP-CIDR6") {
    if (options.includes("src")) return null;
    if (!isIp) return options.includes("no-resolve") ? false : null;
    try {
      const [address, prefix] = test.split("/"),
        version = net.isIP(address);
      if (
        !version ||
        !/^\d+$/.test(prefix) ||
        Number(prefix) > (version === 6 ? 128 : 32)
      )
        return null;
      if (version !== isIp) return false;
      const block = new net.BlockList();
      block.addSubnet(address, Number(prefix), version === 6 ? "ipv6" : "ipv4");
      return block.check(host, version === 6 ? "ipv6" : "ipv4");
    } catch {
      return null;
    }
  }
  if (type === "NETWORK")
    return facts.network ? facts.network.toLowerCase() === test : null;
  if (type === "DST-PORT") {
    if (!facts.port) return null;
    if (!test.split("/").every((part) => /^\d+(?:-\d+)?$/.test(part)))
      return null;
    return test.split("/").some((part) => {
      const [low, high = low] = part.split("-").map(Number);
      return facts.port >= low && facts.port <= high;
    });
  }
  if (["AND", "OR", "NOT"].includes(type)) {
    try {
      const raw =
        value.startsWith("(") && value.endsWith(")")
          ? value.slice(1, -1)
          : value;
      const inputs = splitFields(raw).map((part) => {
        const text =
          part.startsWith("(") && part.endsWith(")") ? part.slice(1, -1) : part;
        const [kind, ...rest] = splitFields(text);
        return condition(kind.toUpperCase(), rest.join(","), facts);
      });
      if (type === "AND")
        return inputs.includes(false)
          ? false
          : inputs.includes(null)
            ? null
            : true;
      if (type === "OR")
        return inputs.includes(true)
          ? true
          : inputs.includes(null)
            ? null
            : false;
      return inputs.length === 1
        ? inputs[0] === null
          ? null
          : !inputs[0]
        : null;
    } catch {
      return null;
    }
  }
  if (
    type === "GEOIP" &&
    !isIp &&
    options.includes("no-resolve") &&
    !options.includes("src")
  )
    return false;
  return null;
}
function parseFacts(input) {
  if (
    typeof input.value !== "string" ||
    !input.value.trim() ||
    input.value.length > 500
  )
    throw new Error("请输入域名或 IP 地址");
  let host = input.value.trim().toLowerCase().replace(/\.$/, "");
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      throw new Error("地址格式不正确");
    }
  }
  host = host.replace(/^\[|\]$/g, "");
  if (!net.isIP(host) && !/^(?:[a-z0-9_-]+\.)*[a-z0-9_-]+$/i.test(host))
    throw new Error("请输入域名或 IP 地址");
  if (
    input.port != null &&
    (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
  )
    throw new Error("端口需为 1–65535");
  if (input.network && !["tcp", "udp"].includes(input.network))
    throw new Error("协议需为 TCP 或 UDP");
  return { host, network: input.network, port: input.port };
}

function scanRules(ruleSets, facts, destination, fallback) {
  let index = 0;
  for (const set of ruleSets) {
    if (set.incomplete)
      return {
        status: "unknown",
        reason: `规则集“${set.name}”未完成导入，无法判断后续规则`,
        index: index + 1,
      };
    for (const rule of set.rules) {
      if (rule.enabled === false) continue;
      index++;
      const matched = condition(
        rule.type,
        rule.value,
        facts,
        rule.options || [],
      );
      if (matched === null)
        return {
          status: "unknown",
          index,
          set: set.name,
          rule: rule.type + "," + rule.value,
          reason:
            "这条规则需要客户端解析域名或取得连接信息，应用内无法确定去向。",
        };
      if (matched)
        return {
          status: "matched",
          index,
          set: set.name,
          rule: rule.type + (rule.type === "MATCH" ? "" : "," + rule.value),
          target: destination(set, rule),
        };
    }
  }
  return fallback(index + 1);
}

function testRules(snapshot, input) {
  if (!snapshot?.template || snapshot.error)
    throw new Error(snapshot?.error || "请选择本地模板");
  return scanRules(snapshot.ruleSets, parseFacts(input), (set, rule) => ruleDestination(snapshot.template, set, rule), index => ({
    status: "default",
    index,
    rule: "模板默认去向",
    target: snapshot.template.defaultPolicy === "PROXY" ? "代理选择" : snapshot.template.defaultPolicy,
  }));
}

function* publishedRules(lines) {
  for (const line of lines) {
    const [type, value, target, ...options] = splitFields(line);
    yield type === "MATCH" ? { type, target: value } : { type, value, target, options };
  }
}

function testPublishedRules(content, input) {
  const facts = parseFacts(input);
  const { rules } = yaml.load(content);
  return scanRules([{ rules: publishedRules(rules) }], facts, (_set, rule) => rule.target, index => ({
    status: "unknown", index, reason: "当前配置里没有匹配的规则。",
  }));
}

module.exports = { condition, testRules, testPublishedRules };
