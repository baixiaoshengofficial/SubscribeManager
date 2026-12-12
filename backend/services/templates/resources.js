const { randomUUID: uuid } = require("node:crypto");
const { dbQuery, withTransaction } = require("../../utils/database/operations");
const core = require("../../utils/templates/subconverterImporter");
const { normalizeRule } = require("../../utils/templates/ruleCompatibility");
const { compileMatcher, validateNodeFilter } = require("../../utils/templates/groupMatching");
const ApiError = require("../../utils/ApiError");
const { ruleSets: bundledRuleSets, ...catalog } = require("../../resources/builtin/catalog.json");
const clone = value => JSON.parse(JSON.stringify(value));
const now = () => new Date().toISOString();
const fail = (message, status = 400) => { throw new ApiError(status, message); };

const table = (kind) =>
  kind === "template" ? "local_templates" : "local_rule_sets";

async function getResource(kind, id) {
  const [row] = await dbQuery(`SELECT * FROM ${table(kind)} WHERE id = ?`, [
    id,
  ]);
  if (!row) fail(kind === "template" ? "模板不存在" : "规则集不存在", 404);
  const value = JSON.parse(row.body);
  if (kind !== "template") value.rules = value.rules.map(normalizeRule);
  return {
    ...value,
    id: row.id,
    name: row.name,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}
function summary(value, ruleSets = []) {
  const result = { ...value };
  if (Array.isArray(value.ruleSetIds)) {
    result.defaultUpdateUrl = defaultTemplateUpdateUrl(value);
    result.updatable = templateCanUpdate(value, ruleSets);
  }
  delete result.snapshots;
  if (result.source) {
    result.source = { ...result.source };
    delete result.source.snapshot;
  }
  if (result.importOrigin) {
    result.importOrigin = { ...result.importOrigin };
    delete result.importOrigin.originalText;
  }
  return result;
}
function defaultTemplateUpdateUrl(template) {
  const builtin = catalog.templates.find(item => item.id === template.builtin?.id);
  return builtin?.updateUrl || (template.importOrigin?.defaultSourceUrl ?? template.importOrigin?.sourceUrl ?? "");
}
function templateCanUpdate(template, ruleSets) {
  return Boolean(template.updateUrl || defaultTemplateUpdateUrl(template) || template.importOrigin?.originalText ||
    ruleSets.some(set => set?.source?.updateUrl || set?.source?.url));
}
function updateAddress(input, previous) {
  if (input === undefined) return previous;
  if (!input) return "";
  if (typeof input !== "string" || input.length > 4000) fail("更新地址不正确");
  try { return core.normalizeUrl(input); } catch (error) { fail(error.message); }
}
async function listLibrary() {
  const [templates, sets] = await Promise.all([
    dbQuery("SELECT * FROM local_templates ORDER BY updated_at DESC"),
    dbQuery("SELECT * FROM local_rule_sets ORDER BY updated_at DESC"),
  ]);
  const parsedSets = new Map(sets.map(row => [row.id, JSON.parse(row.body)]));
  return {
    catalog,
    updates: await dbQuery("SELECT id, kind, resource_id AS resourceId, status, error, updated_at AS updatedAt FROM resource_updates ORDER BY updated_at DESC LIMIT 20"),
    templates: templates.map((row) => {
      const template = JSON.parse(row.body);
      return summary({
        ...template,
        revision: row.revision,
        updatedAt: row.updated_at,
      }, template.ruleSetIds.map(id => parsedSets.get(id)));
    }),
    ruleSets: sets.map((row) => {
      const set = summary({
        ...parsedSets.get(row.id),
        revision: row.revision,
        updatedAt: row.updated_at,
      });
      set.rules = set.rules.map(normalizeRule);
      const count = set.rules.length;
      const unsupported = set.rules.filter(
        (rule) => rule.enabled !== false && rule.unsupported,
      ).length;
      delete set.rules;
      return { ...set, count, unsupported };
    }),
  };
}
function validName(name) {
  if (typeof name !== "string" || !name.trim() || name.length > 100)
    fail("请输入名称，最多 100 个字");
}
function validateTemplate(template) {
  validName(template.name);
  if (
    !Array.isArray(template.ruleSetIds) ||
    template.ruleSetIds.length > 200 ||
    template.ruleSetIds.some((id) => typeof id !== "string") ||
    new Set(template.ruleSetIds).size !== template.ruleSetIds.length
  )
    fail("规则集列表不正确");
  if (
    !Array.isArray(template.policyGroups || []) ||
    (template.policyGroups || []).length > 100
  )
    fail("策略组列表不正确");
  const groups = template.policyGroups || [],
    names = new Set();
  for (const group of groups) {
    if (
      typeof group.name !== "string" ||
      !group.name.trim() ||
      group.name.length > 100 ||
      ["DIRECT", "REJECT", "PROXY"].includes(
        group.name,
      ) ||
      names.has(group.name)
    )
      fail("策略组名称重复、为空或使用了保留名称");
    names.add(group.name);
    if (
      !core.groupTypes.includes(group.type) ||
      !Array.isArray(group.selectors) ||
      group.selectors.some(
        (value) => typeof value !== "string" || value.length > 500,
      )
    )
      fail("策略组类型或匹配条件不正确");
    validateNodeFilter(group.nodeFilter);
    if (group.omitWhenEmpty !== undefined && typeof group.omitWhenEmpty !== "boolean")
      fail("空策略组隐藏设置不正确");
    if (
      group.interval !== undefined &&
      (!Number.isInteger(group.interval) ||
        group.interval < 1 ||
        group.interval > 86400)
    )
      fail("检测间隔需为 1–86400 秒");
    if (group.timeout != null && (!Number.isSafeInteger(group.timeout) || group.timeout < 0))
      fail("检测超时需为非负整数");
  }
  if (typeof template.defaultPolicy !== "string" || !template.defaultPolicy)
    fail("请选择默认去向");
  if (template.chainGroup != null && (typeof template.chainGroup !== "string" ||
    !groups.some(group => group.name === template.chainGroup && group.type === "select")))
    fail("代理链分组需选择模板中已有的手动选择组");
  if (template.ruleSetTargets !== undefined) {
    const targets = template.ruleSetTargets;
    if (!targets || typeof targets !== "object" || Array.isArray(targets) ||
      Object.entries(targets).some(([id, target]) => !template.ruleSetIds.includes(id) ||
        !["PROXY", "DIRECT", "REJECT", "代理选择", ...names].includes(target)))
      fail("请选择模板中已有的规则去向");
  }
}

async function previewGroup({ path, selectors, nodeFilter }) {
  if (typeof path !== "string" || !path || !Array.isArray(selectors) || selectors.length > 100 ||
      selectors.some(value => typeof value !== "string" || value.length > 500))
    fail("请选择订阅并检查节点匹配条件");
  validateNodeFilter(nodeFilter);
  let matchers;
  try {
    matchers = selectors.filter(value => !value.startsWith("[]")).map(value => compileMatcher(value, nodeFilter));
  } catch {
    fail("匹配表达式格式不正确");
  }
  const nodes = await dbQuery(
    `SELECT n.name, n.type FROM nodes n JOIN subscriptions s ON s.id = n.subscription_id
      WHERE s.path = ? AND COALESCE(n.enabled, 1) = 1 AND n.source_missing = 0 AND n.source_excluded = 0
      ORDER BY n.node_order, n.id`, [path],
  );
  const matched = nodes.filter(node => matchers.some(match => match(node)));
  return { count: matched.length, nodes: matched.slice(0, 12) };
}
async function writeResource(db, kind, value) {
  validName(value.name);
  if (kind !== "template") value.rules = value.rules.map(normalizeRule);
  await db.run(
    `INSERT INTO ${table(kind)} (id, name, revision, body, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, revision = excluded.revision, body = excluded.body, updated_at = excluded.updated_at`,
    [
      value.id,
      value.name.trim(),
      value.revision || 1,
      JSON.stringify(value),
      now(),
    ],
  );
}

async function saveTemplate(id, input) {
  return withTransaction(async (db) => {
    const existing = id ? await getResource("template", id) : null;
    if (existing && input.revision !== existing.revision)
      fail("模板已被修改，请刷新后重试", 409);
    const updateUrl = updateAddress(input.updateUrl, existing?.updateUrl);
    const template = {
      ...(existing || {}),
      id: id || uuid(),
      name: input.name,
      description: String(input.description || "").slice(0, 2000),
      ruleSetIds: input.ruleSetIds,
      ruleSetTargets: input.ruleSetTargets === undefined && Array.isArray(input.ruleSetIds) && existing?.ruleSetTargets
        ? Object.fromEntries(Object.entries(existing.ruleSetTargets).filter(([id]) => input.ruleSetIds.includes(id)))
        : input.ruleSetTargets,
      manualRuleSets: existing?.manualRuleSets ||
        (existing ? JSON.stringify(existing.ruleSetIds) !== JSON.stringify(input.ruleSetIds) : undefined),
      policyGroups: input.policyGroups || [],
      defaultPolicy: input.defaultPolicy || "PROXY",
      chainGroup: input.chainGroup === undefined ? existing?.chainGroup || null : input.chainGroup || null,
      updateUrl: existing && updateUrl === defaultTemplateUpdateUrl(existing) ? "" : updateUrl,
      regionGroups: Boolean(input.regionGroups),
      revision: (existing?.revision || 0) + 1,
    };
    validateTemplate(template);
    for (const setId of template.ruleSetIds)
      await getResource("ruleset", setId);
    await writeResource(db, "template", template);
    return summary(template);
  });
}
function textForRules(set) {
  return set.rules
    .map(
      (rule) =>
        `${rule.enabled === false ? "# disabled: " : ""}${[rule.type, ...(rule.type === "MATCH" ? [] : [rule.value]), rule.target, ...(rule.options || [])].join(",")}`,
    )
    .join("\n");
}
function rulesFromText(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 8 * 1024 * 1024)
    fail("规则文本不得超过 8 MB");
  const rules = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    let enabled = true;
    if (line.startsWith("# disabled: ")) {
      enabled = false;
      line = line.slice(12);
    } else if (!line || /^(#|;|\/\/)/.test(line)) continue;
    const parts = core.splitFields(line),
      options = [];
    while (["no-resolve", "src"].includes(parts[parts.length - 1]))
      options.unshift(parts.pop());
    const target = parts.pop();
    if (!target || parts.length < 1) fail("规则缺少去向：" + line);
    const rule = core.parseRule([...parts, ...options].join(","), target);
    rules.push({ ...rule, enabled, id: uuid() });
  }
  if (rules.length > 100000) fail("单个规则集最多 100000 条规则");
  return rules;
}
async function saveRuleSet(id, input) {
  validName(input.name);
  let rules;
  try {
    rules = rulesFromText(input.text);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(error.message);
  }
  return withTransaction(async (db) => {
    const existing = id ? await getResource("ruleset", id) : null;
    if (existing && input.revision !== existing.revision)
      fail("规则集已被修改，请刷新后重试", 409);
    // Keep the original expression when an unchanged generated rule is saved
    // again through the text editor. Newly entered legacy rules already carry it.
    const key = (rule) =>
      JSON.stringify([rule.type, rule.value, rule.target, rule.options || []]);
    const previousRules = new Map();
    for (const rule of existing?.rules || []) {
      const signature = key(rule);
      if (!previousRules.has(signature)) previousRules.set(signature, []);
      previousRules.get(signature).push(rule);
    }
    for (const rule of rules) {
      const previous = previousRules.get(key(rule))?.shift();
      if (!previous) continue;
      rule.id = previous.id;
      if (!rule.compatibility && previous.compatibility) rule.compatibility = previous.compatibility;
    }
    const set = {
      ...(existing || {}),
      id: id || uuid(),
      name: input.name.trim(),
      description: String(input.description || "").slice(0, 2000),
      revision: (existing?.revision || 0) + 1,
      rules,
      incomplete: false,
      locallyEdited: true,
    };
    if (input.updateUrl !== undefined) set.source = { ...set.source, updateUrl: updateAddress(input.updateUrl, set.source?.updateUrl) };
    if (existing?.incomplete) {
      set.source = { ...set.source, manuallyResolved: true };
    }
    await writeResource(db, "ruleset", set);
    return summary({ ...set, rules: undefined });
  });
}
async function disableUnsupported(id, revision) {
  return withTransaction(async (db) => {
    const set = await getResource("ruleset", id);
    if (revision !== set.revision) fail("规则集已被修改，请刷新后重试", 409);
    const count = set.rules.filter(
      (rule) => rule.unsupported && rule.enabled !== false,
    ).length;
    for (const rule of set.rules)
      if (rule.unsupported) {
        rule.enabled = false;
        rule.disabledReason = "用户确认停用当前内核不支持的规则";
      }
    set.revision++;
    await writeResource(db, "ruleset", set);
    return { count, revision: set.revision };
  });
}
async function duplicateResource(kind, id) {
  const original = await getResource(kind, id);
  const copy = {
    ...clone(original),
    id: uuid(),
    name: original.name + " 副本",
    revision: 1,
  };
  if (kind === "ruleset") copy.explicitCopy = true;
  await withTransaction((db) => writeResource(db, kind, copy));
  return summary(copy);
}
async function deleteResource(kind, id) {
  return withTransaction(async (db) => {
    await getResource(kind, id);
    if (kind === "template") {
      const rows = await db.all("SELECT settings FROM subscription_workspaces");
      if (rows.some((row) => JSON.parse(row.settings).templateId === id))
        fail("此模板正被订阅使用，请先切换订阅模板");
    } else {
      const rows = await db.all("SELECT body FROM local_templates");
      if (rows.some((row) => JSON.parse(row.body).ruleSetIds.includes(id)))
        fail("此规则集正被模板使用，请先从模板中移除");
    }
    await db.run(`DELETE FROM ${table(kind)} WHERE id = ?`, [id]);
  });
}
async function templateSnapshot(id) {
  if (!id) return null;
  try {
    const template = await getResource("template", id);
    const sets = [];
    for (const setId of template.ruleSetIds) {
      try {
        sets.push(await getResource("ruleset", setId));
      } catch (error) {
        if (!(error instanceof ApiError && error.statusCode === 404)) throw error;
        return { template, ruleSets: sets, error: "模板引用的规则集已删除" };
      }
    }
    return { template, ruleSets: sets };
  } catch (error) {
    if (!(error instanceof ApiError && error.statusCode === 404)) throw error;
    return { error: "选择的本地模板已删除，请重新选择" };
  }
}

module.exports = {
  listLibrary, defaultTemplateUpdateUrl, templateCanUpdate, getResource, saveTemplate, saveRuleSet,
  disableUnsupported, duplicateResource, deleteResource, templateSnapshot, textForRules, rulesFromText,
  summary, writeResource, validateTemplate, previewGroup, validName,
};
