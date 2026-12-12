const core = require("./subconverterImporter");
const compatibility = require("./ruleCompatibility");
const { compileMatcher } = require("./groupMatching");
const { ruleDestination } = require("./ruleDestination");
const { customTargets, CHAIN_SELECTOR_REFERENCE } = require("../../services/configuration/chainSelector");

function buildTemplatePlan(snapshot) {
  const local = snapshot.localTemplate;
  const plan = {
    groups: [],
    rules: [],
    issues: [],
    ruleCount: 0,
    unsupportedCount: 0,
    unsupportedRules: [],
    ignoredUnsupportedCount: 0,
    compatibilityVersion: compatibility.version,
    adaptableRules: [],
    adaptedRules: [],
    emptyGroups: [],
    runtimeRequirements: [],
    defaultPolicy: "代理选择",
  };
  const chains = snapshot.settings.chains.filter(chain => chain.enabled);
  const chainMembers = chains.map(chain => "chain:" + chain.id);
  const fixedTargets = new Set(customTargets(snapshot.settings.rules));
  if (!snapshot.settings.templateId) {
    // Rules can already target the old group as a single destination.
    // Only that direct reference still needs a compatibility selector.
    if (chainMembers.length && fixedTargets.has("代理链"))
      plan.groups.push({ name: "代理链", type: "select", members: chainMembers, hidden: true });
    return plan;
  }
  if (!local || local.error || !local.template) {
    plan.issues.push(local?.error || "本地模板不存在");
    return plan;
  }
  const { template, ruleSets } = local;
  const nodes = snapshot.nodes.filter((node) => node.enabled !== 0);
  const allNodes = new Map(
    [...snapshot.inventory, ...snapshot.nodes].map((node) => [node.id, node]),
  );
  const chainIds = new Set(chains.map(chain => chain.id));
  const bindings = snapshot.settings.bindings || {};
  const definitions = [...(template.policyGroups || [])];
  if (template.regionGroups) {
    for (const [name, pattern] of [
      ["香港节点", "香港|\\bHK\\b"],
      ["台湾节点", "台湾|台灣|\\bTW\\b"],
      ["日本节点", "日本|\\bJP\\b"],
      ["新加坡节点", "新加坡|狮城|\\bSG\\b"],
      ["美国节点", "美国|美國|\\bUS\\b"],
      [
        "其他地区",
        "加拿大|德国|英国|法国|荷兰|澳大利亚|\\b(CA|DE|GB|UK|FR|NL|AU)\\b",
      ],
    ]) {
      if (!definitions.some(group => group.name === name) &&
          nodes.some(compileMatcher("(?i)" + pattern)))
        definitions.push({
          name,
          type: "select",
          selectors: ["(?i)" + pattern],
          interval: 300,
        });
    }
  }
  fixedTargets.add(template.defaultPolicy);
  for (const set of ruleSets)
    for (const rule of set.rules)
      if (rule.enabled !== false) fixedTargets.add(ruleDestination(template, set, rule));
  const legacy = definitions.find(group => group.name === template.chainGroup);
  const placeholder = legacy && (legacy.selectors || []).every(item => item === "[]REJECT" || item === "[]DIRECT");
  const legacyBound = legacy && Object.hasOwn(bindings, legacy.name);
  const inlineLegacy = placeholder && !legacyBound && !fixedTargets.has(legacy.name) &&
    !configUsesGroup(template.baseConfig, legacy.name);
  const names = new Set(definitions.filter(group => !inlineLegacy || group !== legacy).map(group => group.name));
  const omissions = snapshot.sourceOmissions;
  const reference = (value) =>
    ["DIRECT", "REJECT"].includes(value)
      ? value
      : value === "PROXY" || value === "代理选择"
        ? "group:代理选择"
        : `group:${value}`;
  const legacyFallback = (legacy?.selectors || []).map(item => item.slice(2));
  const memberAliases = { [CHAIN_SELECTOR_REFERENCE]: chainMembers };
  if (inlineLegacy) memberAliases["group:" + legacy.name] = chainMembers.length ? chainMembers : legacyFallback;
  plan.memberAliases = memberAliases;
  const expandMember = member => Object.hasOwn(memberAliases, member) ? memberAliases[member] : [member];
  for (const group of definitions) {
    if (!names.has(group.name)) continue;
    let members = [];
    let affectedBySource = false;
    const explicit = Object.prototype.hasOwnProperty.call(bindings, group.name);
    if (explicit) members = [...bindings[group.name]];
    else if (group === legacy && chainMembers.length)
      members = chainMembers;
    else
      for (const selector of group.selectors || []) {
        if (selector.startsWith("[]"))
          members.push(reference(selector.slice(2)));
        else {
          try {
            const matches = compileMatcher(selector, group.nodeFilter);
            for (const node of nodes)
              if (matches(node)) members.push("node:" + node.id);
            if (omissions?.nodes.some(node =>
              (node.subscription_id == null || node.subscription_id === snapshot.subscription.id) &&
              matches({ ...node, source_missing: 0 })
            ))
              affectedBySource = true;
            // A chain is a usable exit too. Match its final-hop candidates so a
            // Hong Kong entrance does not make a Taiwan exit a Hong Kong route.
            for (const chain of chains) {
              const exits = chain.stages.at(-1).nodeIds.map(id => allNodes.get(id));
              if (exits.length && exits.every(node => node && matches(node)))
                members.push("chain:" + chain.id);
            }
          } catch {
            plan.issues.push(
              `策略组“${group.name}”的匹配条件无法解析，请修改条件或手动选择成员`,
            );
          }
        }
      }
    if (inlineLegacy && members.includes("group:" + legacy.name) && !chainMembers.length && omissions?.chainIds.size)
      affectedBySource = true;
    if (members.includes(CHAIN_SELECTOR_REFERENCE)) affectedBySource = true;
    members = [...new Set(members.flatMap(expandMember))].filter((member) => {
      const unavailable = omissions && (
        (member.startsWith("node:") && omissions.nodeIds.has(Number(member.slice(5)))) ||
        (member.startsWith("chain:") && omissions.chainIds.has(member.slice(6)))
      );
      if (unavailable) affectedBySource = true;
      return !unavailable;
    });
    if (!members.length && affectedBySource && nodes.length && !group.omitWhenEmpty)
      members = names.has("代理选择")
        ? nodes.map(node => "node:" + node.id)
        : ["group:代理选择"];
    for (const member of members) {
      if (member.startsWith("node:")) {
        const node = allNodes.get(Number(member.slice(5)));
        if (!node || node.enabled === 0)
          plan.issues.push(`策略组“${group.name}”引用的节点已删除或停用`);
      } else if (member.startsWith("chain:")) {
        if (!chainIds.has(member.slice(6)))
          plan.issues.push(`策略组“${group.name}”引用的代理链已删除或停用`);
      } else if (member.startsWith("group:")) {
        if (!names.has(member.slice(6)) && member !== "group:代理选择")
          plan.issues.push(
            `策略组“${group.name}”引用了不存在的组：${member.slice(6)}`,
          );
      } else if (!["DIRECT", "REJECT"].includes(member))
        plan.issues.push(`策略组“${group.name}”包含无效成员`);
    }
    if (["DIRECT", "REJECT"].includes(group.name))
      plan.issues.push(`策略组“${group.name}”使用了保留名称，请在模板中改名`);
    if (!core.groupTypes.includes(group.type))
      plan.issues.push(`策略组“${group.name}”的类型暂不支持`);
    plan.groups.push({ ...group, members, explicit, ...(group === legacy && placeholder && !legacyBound ? { hidden: true } : {}) });
  }
  if (plan.groups.some(group => group.omitWhenEmpty)) {
    const protectedNames = new Set([...fixedTargets, "代理选择"]);
    for (const group of plan.groups.filter(item => item.omitWhenEmpty))
      if (configUsesGroup(template.baseConfig, group.name)) protectedNames.add(group.name);
    omitEmptyGroups(plan, names, protectedNames);
  }
  for (const group of plan.groups) {
    if (group.members.length) continue;
    plan.emptyGroups.push(group.name);
    plan.issues.push(`策略组“${group.name}”没有匹配的节点，请在订阅中绑定节点或代理链`);
  }
  const graph = new Map(
    plan.groups.map((group) => [
      group.name,
      group.members
        .filter((member) => member.startsWith("group:"))
        .map((member) => member.slice(6)),
    ]),
  );
  const visiting = new Set(),
    done = new Set();
  function visit(name) {
    if (visiting.has(name)) {
      plan.issues.push("策略组存在循环引用：" + name);
      return;
    }
    if (done.has(name)) return;
    visiting.add(name);
    for (const next of graph.get(name) || []) visit(next);
    visiting.delete(name);
    done.add(name);
  }
  for (const name of names) visit(name);
  for (const issue of template.importOrigin?.issues || []) {
    if (
      issue.blocking && issue.key !== "未映射规则类型" &&
      !(
        issue.key === "规则未完成本地化" &&
        ruleSets.some(
          (set) =>
            String(set.source?.index + 1).padStart(2, "0") ===
              issue.location.split(" · ")[0] &&
            set.source?.manuallyResolved &&
            !set.incomplete,
        )
      )
    )
      plan.issues.push(
        `${issue.location}：${issue.key} ${typeof issue.value === "string" ? issue.value : JSON.stringify(issue.value)}`,
      );
  }
  for (const set of ruleSets) {
    if (set.incomplete)
      plan.issues.push(`规则集“${set.name}”缺少依赖，请重试导入或补全规则`);
    for (const original of set.rules) {
      const rule = compatibility.normalizeRule(original);
      if (rule.enabled === false) continue;
      if (rule.compatibility) {
        plan.adaptedRules.push({
          id: rule.id,
          label: rule.compatibility.label,
          original: rule.compatibility.original.value,
          target: rule.target,
          change: rule.compatibility.change,
          replacement: { type: rule.type, value: rule.value },
        });
      }
      if (rule.unsupported || !core.ruleTypes.includes(rule.type)) {
        plan.unsupportedCount++;
        plan.unsupportedRules.push({
          id: rule.id,
          type: rule.type,
          value: rule.value,
          setId: set.id,
          setName: set.name,
          target: rule.target,
          reason: compatibility.unsupportedReason(rule),
        });
        continue;
      }
      const target = ruleDestination(template, set, rule);
      if (
        !["DIRECT", "REJECT", "代理选择"].includes(target) &&
        !names.has(target)
      )
        plan.issues.push(`规则集“${set.name}”引用了不存在的策略组：${target}`);
      plan.rules.push({ ...rule, target });
      if (
        ["GEOIP", "GEOSITE", "SRC-GEOIP", "IP-ASN", "SRC-IP-ASN"].includes(
          rule.type,
        )
      )
        plan.runtimeRequirements.push(rule.type + " " + rule.value);
    }
  }
  if (plan.unsupportedCount)
    plan.issues.push(
      `模板中有 ${plan.unsupportedCount} 条规则未能完成格式转换，请检查原始内容或重新导入`,
    );
  plan.defaultPolicy =
    template.defaultPolicy === "PROXY" ? "代理选择" : template.defaultPolicy;
  if (
    !["DIRECT", "REJECT", "代理选择"].includes(plan.defaultPolicy) &&
    !names.has(plan.defaultPolicy)
  )
    plan.issues.push("模板默认去向不存在：" + plan.defaultPolicy);
  plan.ruleCount = plan.rules.length;
  plan.runtimeRequirements = [...new Set(plan.runtimeRequirements)];
  plan.issues = [...new Set(plan.issues)];
  return plan;
}

function configUsesGroup(value, name) {
  if (typeof value === "string") return value === name || value.split("#")[1]?.split("&")[0] === name;
  return value && typeof value === "object" && Object.values(value).some(item => configUsesGroup(item, name));
}

function omitEmptyGroups(plan, names, protectedNames) {
  const omitted = new Set();
  for (const group of plan.groups.filter(group => group.explicit))
    for (const member of group.members)
      if (member.startsWith("group:")) protectedNames.add(member.slice(6));
  for (let changed = true; changed;) {
    changed = false;
    for (const group of plan.groups) {
      if (omitted.has(group.name)) continue;
      group.members = group.members.filter(member =>
        !member.startsWith("group:") || !omitted.has(member.slice(6)));
      if (!group.members.length && group.omitWhenEmpty && !group.explicit && !protectedNames.has(group.name)) {
        omitted.add(group.name);
        names.delete(group.name);
        changed = true;
      }
    }
  }
  plan.groups = plan.groups.filter(group => !omitted.has(group.name));
}
function renderRule(rule) {
  return [
    rule.type,
    ...(rule.type === "MATCH" ? [] : [rule.value]),
    rule.target,
    ...(rule.options || []),
  ].join(",");
}
module.exports = { buildTemplatePlan, renderRule };
