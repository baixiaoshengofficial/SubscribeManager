const yaml = require("js-yaml");
const { fail, normalizeUrl } = require("./sourceSyntax");
const { parseRule, parseRuleContent } = require("./sourceRules");

const { safeBaseKeys } = require("./baseConfig");

async function resolveConfig(
  config,
  {
    load,
    baseUrl = "",
    onProgress = () => {},
    name = "导入模板",
    id = () => Math.random().toString(36).slice(2),
    signal,
  } = {},
) {
  const resources = [],
    cache = new Map(),
    issues = [...config.unmapped],
    sets = [],
    runtime = new Set();
  let sequence = 0,
    base = config.base || {},
    baseUrlResolved = "";
  const aborted = () => {
    if (signal?.aborted) fail("导入已取消。");
  };
  async function get(url, kind) {
    aborted();
    url = normalizeUrl(url, baseUrl);
    if (cache.has(url)) return cache.get(url);
    const item = { url, kind, status: "loading", bytes: 0 };
    resources.push(item);
    const task = (async () => {
      try {
        const text = await load(url);
        aborted();
        if (typeof text !== "string") fail("资源内容不是文本。");
        if (text.length > 10 * 1024 * 1024) fail("单个资源超过 10 MB 上限。");
        if (/^\s*<!doctype|^\s*<html/i.test(text)) fail("资源返回 HTML。");
        item.bytes = new Blob([text]).size;
        item.status = "ready";
        item.text = text;
        return text;
      } catch (e) {
        item.status = "failed";
        item.error = e.message;
        throw e;
      } finally {
        onProgress({ resources, sets });
      }
    })();
    cache.set(url, task);
    return task;
  }
  if (config.settings.clash_rule_base) {
    try {
      baseUrlResolved = normalizeUrl(config.settings.clash_rule_base, baseUrl);
      const text = await get(baseUrlResolved, "原生基础配置");
      base = yaml.load(text, { schema: yaml.JSON_SCHEMA }) || {};
      if (typeof base !== "object" || Array.isArray(base))
        fail("基础配置需为 YAML 映射。");
    } catch (e) {
      issues.push({
        location: "基础配置",
        key: "加载失败",
        value: e.message,
        blocking: true,
      });
    }
  }
  const providers = base["rule-providers"] || {},
    baseConfig = {};
  for (const [key, value] of Object.entries(base)) {
    if (safeBaseKeys.includes(key)) baseConfig[key] = value;
    else if (
      ["proxies", "proxy-groups", "rules"].includes(key) &&
      (!value || !value.length)
    )
      continue;
    else if (key !== "rule-providers")
      issues.push({ location: "基础配置", key, value, blocking: true });
  }
  const entries = await Promise.all(
    config.entries.map(async (entry, index) => {
      aborted();
      const title = String(index + 1).padStart(2, "0") + " · " + entry.group;
      let rules = [],
        sourceUrl = "",
        provider = "",
        parser = { behavior: "classical", format: "text" };
      try {
        if (entry.source.startsWith("[]")) {
          const inline = entry.source.slice(2);
          if (inline.startsWith("RULE-SET,")) {
            provider = inline.slice(9).trim();
            const p = providers[provider];
            if (!p) fail("基础配置不存在 provider：" + provider);
            if (p.type !== "http" && p.type !== "inline")
              fail("不支持的 provider 类型：" + p.type);
            parser = { behavior: p.behavior || "classical", format: p.format || "yaml" };
            if (p.type === "inline") {
              if (!Array.isArray(p.payload))
                fail("inline provider 缺少 payload。");
              rules = parseRuleContent(p.payload.join("\n"), entry.group, {
                behavior: p.behavior || "classical",
                format: "text",
              });
            } else {
              if (p.format === "mrs")
                fail("MRS 二进制规则暂不能转为可编辑文本。");
              sourceUrl = normalizeUrl(entry.updateUrl || p.url, baseUrlResolved || baseUrl);
              rules = parseRuleContent(
                await get(sourceUrl, "原生 provider · " + provider),
                entry.group,
                {
                  behavior: p.behavior || "classical",
                  format: p.format || "yaml",
                },
              );
            }
          } else rules = [parseRule(inline, entry.group)];
        } else {
          let address = entry.source,
            behavior = "classical",
            format = "text";
          const prefix = address.match(
            /^(clash-domain|clash-ipcidr|clash-classic|surge):/,
          );
          if (prefix) {
            address = address.slice(prefix[0].length);
            if (prefix[1] !== "surge") format = "yaml";
            behavior =
              prefix[1] === "clash-domain"
                ? "domain"
                : prefix[1] === "clash-ipcidr"
                  ? "ipcidr"
                  : "classical";
          }
          sourceUrl = normalizeUrl(address, baseUrl);
          parser = { behavior, format };
          rules = parseRuleContent(
            await get(sourceUrl, "远程规则列表"),
            entry.group,
            { behavior, format },
          );
        }
        const unknown = rules.filter((r) => r.unsupported);
        if (unknown.length)
          issues.push({
            location: title,
            key: "未映射规则类型",
            value: [...new Set(unknown.map((r) => r.type))].join("、"),
            blocking: true,
            compatibility: true,
          });
        for (const r of rules)
          if (["GEOIP", "GEOSITE", "SRC-GEOIP"].includes(r.type))
            runtime.add(r.type + " " + r.value);
        return {
          id: id(),
          name:
            title +
            (provider
              ? " · " + provider
              : sourceUrl
                ? " · " + new URL(sourceUrl).pathname.split("/").pop()
                : " · 内联"),
          description: config.format === "yaml"
            ? "从妙妙屋 V3 YAML 转为本地规则。"
            : "从 Subconverter " + config.format.toUpperCase() + " 转为本地规则；来源仅作追溯。",
          revision: 1,
          rules: rules.map((r) => ({ ...r, id: id() })),
          imported: true,
          source: {
            url: sourceUrl,
            provider,
            inline: sourceUrl ? "" : entry.source,
            index,
            target: entry.group,
            ...parser,
          },
        };
      } catch (e) {
        issues.push({
          location: title,
          key: "规则未完成本地化",
          value: e.message,
          blocking: true,
        });
        return {
          id: id(),
          name: title,
          description: "资源读取或解析失败，未作为完整规则导入。",
          revision: 1,
          rules: [],
          imported: true,
          incomplete: true,
          source: { url: sourceUrl, provider, index },
        };
      }
    }),
  );
  aborted();
  // Preserve entry priority exactly. Only the final terminal rule becomes template fallback.
  let defaultPolicy = "PROXY";
  for (const set of entries) sets.push(set);
  const last = sets[sets.length - 1];
  if (last?.rules.length === 1 && last.rules[0].type === "MATCH") {
    defaultPolicy = last.rules[0].target;
    sets.pop();
  }
  for (const item of issues)
    if (item.blocking === undefined) item.blocking = true;
  const policyGroups = config.groups.map((g) => ({ ...g, id: id() }));
  const importedAt = new Date().toISOString();
  const template = {
    id: id(),
    name,
    description:
      "由 " +
      config.format.toUpperCase() +
      " 模板导入；外部规则已抓取快照后转为可编辑本地规则。",
    revision: 1,
    ruleSetIds: sets.map((s) => s.id),
    defaultPolicy,
    chainGroup: config.settings.subscribemanager_chain_group || null,
    dns:
      Array.isArray(baseConfig.dns?.nameserver) &&
      baseConfig.dns.nameserver.every((v) => typeof v === "string")
        ? baseConfig.dns.nameserver
        : ["1.1.1.1", "8.8.8.8"],
    regionGroups: false,
    policyGroups,
    baseConfig,
    importOrigin: {
      format: config.format,
      sourceUrl: baseUrl,
      importedAt,
      settings: config.settings,
      issues,
      runtimeRequirements: [...runtime],
      status: issues.some((x) => x.blocking) ? "incomplete" : "ready",
      dependencyCount: resources.length,
      ruleCount: sets.reduce((n, s) => n + s.rules.length, 0),
      groupCount: policyGroups.length,
    },
    snapshots: resources
      .filter((r) => r.status === "ready")
      .map((r) => ({
        url: r.url,
        text: r.text,
        bytes: r.bytes,
        kind: r.kind,
        importedAt,
      })),
  };
  return {
    template,
    ruleSets: sets,
    resources: resources.map(({ text, ...r }) => r),
    issues,
    runtimeRequirements: [...runtime],
    status: template.importOrigin.status,
    ruleCount: template.importOrigin.ruleCount,
    groupCount: policyGroups.length,
  };
}

module.exports = { resolveConfig, safeBaseKeys };
