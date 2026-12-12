const { createHash } = require("node:crypto");
const { normalizeRule } = require("../utils/templates/ruleCompatibility");
const { parseRule, parseRuleContent } = require("../utils/templates/sourceRules");

const address = source => source.updateUrl || source.url || "";
const destination = set => set.source.target || set.rules[0]?.target || "";
const eligible = set => set.imported && set.source && !set.incomplete &&
  !set.locallyEdited && !set.explicitCopy && !set.name.endsWith(" 副本") &&
  !set.source.manuallyResolved && (address(set.source) || set.source.inline);

function sourceKey(set, { historical = false } = {}) {
  const source = set.source;
  // The slot and provider are also used when applying template-specific source overrides.
  return JSON.stringify([
    set.name, source.index ?? null, source.provider || "", source.inline || "",
    destination(set), source.behavior || "classical", source.format || "text",
    historical && source.localFile && source.repo
      ? [source.repo, source.localFile]
      : [source.url || "", address(source)],
  ]);
}

function fingerprint(rules) {
  const hash = createHash("sha256");
  for (const original of rules) {
    const rule = normalizeRule(original);
    hash.update(JSON.stringify([
      rule.type, rule.value, rule.target, rule.options || [], rule.enabled !== false,
      Boolean(rule.unsupported), rule.disabledReason || "", rule.compatibility || null,
    ]) + "\n");
  }
  return hash.digest("hex");
}

const matchKey = set => JSON.stringify([sourceKey(set), set.description || "", fingerprint(set.rules)]);
const decode = row => ({ ...JSON.parse(row.body), revision: row.revision });

async function findReusable(db, sets, reserved = []) {
  const incoming = sets.filter(eligible);
  const names = [...new Set(incoming.map(set => set.name))];
  if (!names.length) return new Map();
  const candidates = await db.all(
    `SELECT * FROM local_rule_sets WHERE name IN (${names.map(() => "?").join(",")}) ORDER BY updated_at DESC, id`, names,
  );
  const byKey = new Map();
  for (const set of candidates.map(decode).filter(eligible)) {
    const key = matchKey(set);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(set.id);
  }
  const used = new Set([...sets.map(set => set.id), ...reserved]);
  const replacements = new Map();
  for (const set of incoming) {
    const existing = byKey.get(matchKey(set))?.find(id => !used.has(id));
    if (!existing) continue;
    replacements.set(set.id, existing);
    used.add(existing);
  }
  return replacements;
}

function remapTemplateRules(template, replacements) {
  if (!replacements.size) return;
  const idFor = id => replacements.get(id) || id;
  template.ruleSetIds = template.ruleSetIds.map(idFor);
  if (template.ruleSetTargets) {
    template.ruleSetTargets = Object.fromEntries(
      Object.entries(template.ruleSetTargets).map(([id, target]) => [idFor(id), target]),
    );
  }
}

function isPristine(set) {
  if (set.revision === 1) return true;
  const source = set.source;
  if (source.updateUrl && source.updateUrl !== source.url) return false;
  try {
    const baseline = source.snapshot
      ? parseRuleContent(source.snapshot, destination(set), source)
      : source.inline?.startsWith("[]") && !source.provider
        ? [parseRule(source.inline.slice(2), destination(set))]
        : null;
    return baseline && fingerprint(baseline) === fingerprint(set.rules);
  } catch {
    return false;
  }
}

function remapRuleFlags(settings, replacements) {
  const idsFor = ids => [...new Set(ids.map(id => replacements.get(id) || id))];
  if (settings.disabledTemplateRuleIds) settings.disabledTemplateRuleIds = idsFor(settings.disabledTemplateRuleIds);
  if (settings.templateRuleAdaptations?.ruleIds) {
    settings.templateRuleAdaptations.ruleIds = idsFor(settings.templateRuleAdaptations.ruleIds);
  }
}

async function archive(db, id, replacement) {
  await db.run(
    `INSERT INTO archived_rule_sets (id, name, revision, body, updated_at, replacement_id)
     SELECT id, name, revision, body, updated_at, ? FROM local_rule_sets WHERE id = ?`, [replacement, id],
  );
  await db.run("DELETE FROM local_rule_sets WHERE id = ?", [id]);
}

async function consolidate(db, writeResource) {
  const templates = (await db.all("SELECT * FROM local_templates")).map(decode);
  const byId = new Map(templates.map(template => [template.id, template]));
  const uses = new Map();
  for (const template of templates) {
    for (const id of template.ruleSetIds) {
      if (!uses.has(id)) uses.set(id, new Set());
      uses.get(id).add(template.id);
    }
  }
  const sets = (await db.all("SELECT * FROM local_rule_sets ORDER BY updated_at DESC, id"))
    .map(decode).filter(eligible);
  // Prefer existing references, then the current bundled standalone entry.
  const rank = set => uses.has(set.id) ? 2 : Number(set.id.startsWith("builtin-rule-"));
  sets.sort((a, b) => rank(b) - rank(a));
  const exact = new Map();
  const current = new Map();
  const changedTemplates = new Map();
  for (const set of sets) {
    const key = matchKey(set);
    const related = uses.get(set.id) || new Set();
    const historicalKey = sourceKey(set, { historical: true });
    const identical = exact.get(key)?.find(candidate =>
      ![...related].some(id => uses.get(candidate.id)?.has(id)),
    );
    const successor = !related.size && current.get(historicalKey);
    const keep = identical || (
      successor && isPristine(set) &&
      (successor.description === set.description ||
        /^从 Subconverter (INI|TOML) 转为本地规则；来源仅作追溯。$/.test(set.description))
        ? successor : null
    );
    if (!keep) {
      if (!exact.has(key)) exact.set(key, []);
      exact.get(key).push(set);
      if (rank(set) && !current.has(historicalKey)) current.set(historicalKey, set);
      continue;
    }
    if (related.size) {
      if (!uses.has(keep.id)) uses.set(keep.id, new Set());
      for (const templateId of related) {
        uses.get(keep.id).add(templateId);
        const template = byId.get(templateId);
        remapTemplateRules(template, new Map([[set.id, keep.id]]));
        if (!changedTemplates.has(templateId)) changedTemplates.set(templateId, new Map());
        const ruleIds = changedTemplates.get(templateId);
        set.rules.forEach((rule, index) => ruleIds.set(rule.id, keep.rules[index].id));
      }
    }
    await archive(db, set.id, keep.id);
  }
  for (const [id] of changedTemplates) {
    const template = byId.get(id);
    template.revision++;
    await writeResource(db, "template", template);
  }
  if (!changedTemplates.size) return;
  for (const row of await db.all("SELECT subscription_id, settings FROM subscription_workspaces")) {
    const settings = JSON.parse(row.settings);
    const replacements = changedTemplates.get(settings.templateId);
    if (!replacements) continue;
    remapRuleFlags(settings, replacements);
    const updated = JSON.stringify(settings);
    if (updated !== row.settings) await db.run(
      "UPDATE subscription_workspaces SET settings = ?, revision = revision + 1 WHERE subscription_id = ?",
      [updated, row.subscription_id],
    );
  }
}

module.exports = { findReusable, remapTemplateRules, consolidate };
