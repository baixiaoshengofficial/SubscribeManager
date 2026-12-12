const parseToml = require("@iarna/toml/parse-string.js");
const { parseMihomoTemplate } = require("./mihomoTemplateParser");
const { fail, splitFields } = require("./sourceSyntax");

const groupTypes = ["select", "url-test", "fallback", "load-balance"];
const knownSettings = [
  "subscribemanager_chain_group",
  "clash_rule_base",
  "enable_rule_generator",
  "overwrite_original_rules",
];
const emojiSettings = new Set(["add_emoji", "remove_old_emoji"]);
function supportsSetting(key, value) {
  // Local matching already preserves the original node name and its flag.
  return knownSettings.includes(key) || (emojiSettings.has(key) && value === false);
}

function parseIni(text) {
  const result = { settings: {}, groups: [], entries: [], unmapped: [] };
  let section = "";
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const raw = line.trim();
    if (!raw || /^[;#]/.test(raw)) continue;
    if (/^\[.*\]$/.test(raw)) {
      section = raw.slice(1, -1).toLowerCase();
      continue;
    }
    const equal = raw.indexOf("=");
    if (equal < 1) fail("INI 第 " + (index + 1) + " 行缺少 key=value。");
    const key = raw.slice(0, equal).trim(),
      value = raw.slice(equal + 1).trim();
    if (section !== "custom") {
      result.unmapped.push({
        location: "第 " + (index + 1) + " 行",
        key: "[" + section + "] " + key,
        value,
      });
      continue;
    }
    if (key === "ruleset") {
      const comma = value.indexOf(",");
      if (comma < 1)
        fail("INI 第 " + (index + 1) + " 行 ruleset 缺少策略或内容。");
      result.entries.push({
        group: value.slice(0, comma).trim(),
        source: value.slice(comma + 1).trim(),
      });
    } else if (key === "custom_proxy_group") {
      const parts = value.split("`"),
        name = parts.shift(),
        type = parts.shift();
      if (!name || !type)
        fail("INI 策略组格式无效，第 " + (index + 1) + " 行。");
      const g = { name, type, selectors: parts.filter(Boolean), interval: 300 };
      if (["url-test", "fallback", "load-balance"].includes(type)) {
        if (parts.length < 3) fail("策略组 " + name + " 缺少检测地址或间隔。");
        const times = parts.pop().split(",");
        if (times.length > 3) fail("策略组 " + name + " 有未识别的检测参数。");
        g.interval = Number(times[0]);
        g.url = parts.pop();
        g.selectors = parts.filter(Boolean);
        if (times[1]) g.timeout = Number(times[1]);
        if (times[2]) g.tolerance = Number(times[2]);
        if (type === "load-balance") g.strategy = "consistent-hashing";
      }
      result.groups.push(g);
    } else {
      if (Object.prototype.hasOwnProperty.call(result.settings, key))
        fail("INI 重复设置：" + key);
      result.settings[key] =
        value === "true" ? true : value === "false" ? false : value;
      if (!supportsSetting(key, result.settings[key]))
        result.unmapped.push({ location: "custom", key, value });
    }
  }
  return result;
}
function parseTomlConfig(text) {
  let data;
  try {
    data = JSON.parse(
      JSON.stringify(parseToml(text), (key, value) =>
        typeof value === "bigint" ? String(value) : value,
      ),
    );
  } catch (e) {
    fail("TOML 解析失败：" + e.message);
  }
  const custom = data.custom || {},
    result = { settings: { ...custom }, groups: [], entries: [], unmapped: [] };
  if (data.version !== undefined && data.version !== 1)
    result.unmapped.push({
      location: "根配置",
      key: "version",
      value: String(data.version),
    });
  for (const [key, value] of Object.entries(data))
    if (!["version", "custom", "custom_groups", "rulesets"].includes(key))
      result.unmapped.push({ location: "根配置", key, value });
  for (const [key, value] of Object.entries(custom))
    if (!supportsSetting(key, value))
      result.unmapped.push({ location: "custom", key, value });
  if (data.custom_groups !== undefined && !Array.isArray(data.custom_groups))
    fail("TOML custom_groups 必须为数组表。");
  for (const g of data.custom_groups || []) {
    const group = {
      name: g.name,
      type: g.type,
      selectors: g.rule || [],
      interval: g.interval === undefined ? 300 : g.interval,
    };
    for (const key of [
      "url",
      "strategy",
      "tolerance",
      "timeout",
      "lazy",
      "disable_udp",
    ])
      if (g[key] !== undefined) group[key] = g[key];
    for (const [key, value] of Object.entries(g))
      if (
        ![
          "name",
          "type",
          "rule",
          "url",
          "strategy",
          "tolerance",
          "interval",
          "timeout",
          "lazy",
          "disable_udp",
        ].includes(key)
      )
        result.unmapped.push({ location: "策略组 " + g.name, key, value });
    result.groups.push(group);
  }
  if (data.rulesets !== undefined && !Array.isArray(data.rulesets))
    fail("TOML rulesets 必须为数组表。");
  for (const r of data.rulesets || []) {
    if (typeof r.group !== "string" || typeof r.ruleset !== "string")
      fail("TOML 每个 rulesets 需包含字符串 group 与 ruleset。");
    result.entries.push({ group: r.group, source: r.ruleset });
    for (const [key, value] of Object.entries(r))
      if (!["group", "ruleset"].includes(key))
        result.unmapped.push({ location: "rulesets", key, value });
  }
  return result;
}
function parseConfig(text, format = "auto", fileName = "") {
  if (typeof text !== "string" || !text.trim())
    fail("请先选择文件、读取 URL 或粘贴模板。");
  if (text.length > 2 * 1024 * 1024) fail("模板上限为 2 MB。");
  text = text.replace(/^\uFEFF/, "");
  if (/^\s*<!doctype|^\s*<html/i.test(text))
    fail("读取到 HTML 网页，请使用 GitHub 文件链接或 Raw 地址。");
  if (format === "auto" && (/\.ya?ml(?:\?|$)/i.test(fileName) ||
      (/^proxy-groups\s*:/m.test(text) && /^rules\s*:/m.test(text)))) format = "yaml";
  if (format === "auto")
    format =
      /\.toml(?:\?|$)/i.test(fileName) ||
      /^\s*\[\[(custom_groups|rulesets)\]\]/m.test(text) ||
      /^\s*version\s*=\s*1\s*$/m.test(text)
        ? "toml"
        : "ini";
  const result =
    format === "toml"
      ? parseTomlConfig(text)
      : format === "ini"
        ? parseIni(text)
        : format === "yaml"
          ? parseMihomoTemplate(text, splitFields)
          : fail("仅支持 INI、TOML 或妙妙屋 V3 YAML 模板。");
  result.format = format;
  if (!result.groups.length && !result.entries.length)
    fail("没有识别到策略组或规则。");
  for (const key of ["enable_rule_generator", "overwrite_original_rules"])
    if (result.settings[key] === false)
      result.unmapped.push({ location: "custom", key, value: false });
  const names = new Set();
  for (const g of result.groups) {
    if (typeof g.name !== "string" || !g.name.trim())
      fail("策略组名称不能为空。");
    if (names.has(g.name) || ["DIRECT", "REJECT", "PROXY"].includes(g.name))
      fail("策略组名称重复或占用保留名称：" + g.name);
    names.add(g.name);
    if (!groupTypes.includes(g.type))
      result.unmapped.push({
        location: "策略组 " + g.name,
        key: "type",
        value: g.type,
      });
    if (
      !Array.isArray(g.selectors) ||
      g.selectors.some((s) => typeof s !== "string")
    )
      fail("策略组 " + g.name + " 的 rule 必须为字符串数组。");
    if (!Number.isInteger(g.interval) || g.interval < 1 || g.interval > 86400)
      fail("策略组 " + g.name + " 的检测间隔需为 1–86400 秒。");
    if (g.timeout != null && (!Number.isSafeInteger(g.timeout) || g.timeout < 0))
      fail("策略组 " + g.name + " 的超时需为非负整数。");
    g.bindings = [];
  }
  if (result.settings.subscribemanager_chain_group !== undefined) {
    const name = result.settings.subscribemanager_chain_group;
    if (typeof name !== "string" || !result.groups.some(group => group.name === name && group.type === "select"))
      fail("subscribemanager_chain_group 需指向一个已定义的 select 策略组。");
  }
  for (const g of result.groups)
    for (const selector of g.selectors)
      if (selector.startsWith("[]")) {
        const ref = selector.slice(2);
        if (!names.has(ref) && !["DIRECT", "REJECT"].includes(ref))
          result.unmapped.push({
            location: "策略组 " + g.name,
            key: "未解析成员引用",
            value: ref,
          });
      }
  for (const entry of result.entries)
    if (
      !names.has(entry.group) &&
      !["DIRECT", "REJECT", "PROXY"].includes(entry.group)
    )
      result.unmapped.push({
        location: "规则去向",
        key: "未定义策略组",
        value: entry.group,
      });
  const graph = new Map(
    result.groups.map((g) => [
      g.name,
      g.selectors
        .filter((s) => s.startsWith("[]"))
        .map((s) => s.slice(2))
        .filter((s) => names.has(s)),
    ]),
  );
  const active = new Set(),
    done = new Set();
  function visit(name) {
    if (active.has(name)) fail("策略组存在循环引用：" + name);
    if (done.has(name)) return;
    active.add(name);
    for (const next of graph.get(name) || []) visit(next);
    active.delete(name);
    done.add(name);
  }
  for (const name of names) visit(name);
  return result;
}

module.exports = { groupTypes, parseIni, parseTomlConfig, parseConfig };
