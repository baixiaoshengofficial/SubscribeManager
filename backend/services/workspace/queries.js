const { dbQuery, withTransaction } = require("../../utils/database/operations");
const { listNodeSources } = require("../nodeSources/storage");
const { templateSnapshot, summary: resourceSummary } = require("../templates/resources");
const { buildTemplatePlan } = require("../../utils/templates/templatePlan");
const { refreshOutput, outputStatus, outputSignature, currentCompiler } = require("../configuration/outputCache");
const { withAvailableSources } = require("../configuration/sourceAvailability");
const ApiError = require("../../utils/ApiError");
const fail = (message, status = 400) => { throw new ApiError(status, message); };
const DEFAULT_SETTINGS = { chains: [], rules: "" };

async function subscription(path) {
  const [sub] = await dbQuery(
    "SELECT id, name, path, subconvert_url, custom_template, use_default_template FROM subscriptions WHERE path = ?",
    [path],
  );
  if (!sub) fail("订阅不存在", 404);
  return sub;
}

function referencedNodeIds(settings) {
  const ids = new Set(
    settings.chains.flatMap((chain) =>
      chain.stages.flatMap((stage) => stage.nodeIds),
    ),
  );
  for (const members of Object.values(settings.bindings || {}))
    for (const member of members)
      if (member.startsWith("node:")) ids.add(Number(member.slice(5)));
  return ids;
}

async function loadSnapshot(db, sub) {
  const groups = await db.all(
    "SELECT * FROM node_groups WHERE subscription_id = ? ORDER BY position, id",
    [sub.id],
  );
  const nodes = await db.all(
    "SELECT id, name, original_link, type, source_name, source_id, source_missing, group_id, node_order, enabled, created_at FROM nodes WHERE subscription_id = ? AND source_excluded = 0 AND source_missing = 0 ORDER BY node_order, id",
    [sub.id],
  );
  const state = await db.get(
    "SELECT settings, revision FROM subscription_workspaces WHERE subscription_id = ?",
    [sub.id],
  );
  const settings = state
    ? JSON.parse(state.settings)
    : { ...DEFAULT_SETTINGS };
  const referenced = referencedNodeIds(settings);
  const inventory = await db.all(
    `SELECT n.id, n.subscription_id, n.name, CASE WHEN n.source_excluded = 0 AND n.source_missing = 0 THEN n.original_link END AS original_link,
      n.type, n.enabled, n.source_id, n.source_missing, n.source_excluded, s.name AS subscription_name
     FROM nodes n JOIN subscriptions s ON n.subscription_id = s.id
     WHERE n.id IN (SELECT value FROM json_each(?)) OR n.subscription_id = ?
     ORDER BY s.id, n.node_order, n.id`,
    [JSON.stringify([...referenced]), sub.id],
  );
  const localTemplate = settings.templateId
    ? await templateSnapshot(settings.templateId)
    : null;
  const snapshot = {
    subscription: sub,
    groups,
    nodes,
    settings,
    inventory: inventory.filter((node) => referenced.has(node.id) || (node.subscription_id === sub.id && (node.source_excluded || node.source_missing))),
    ...(localTemplate ? { localTemplate } : {}),
  };
  return { snapshot, inventory, referenced, revision: state?.revision || 0 };
}

async function readWorkspace(path, { includeTemplate = false } = {}) {
  return withTransaction(async (db) => {
    const sub = await subscription(path);
    const { snapshot, inventory, referenced, revision } = await loadSnapshot(db, sub);
    const { localTemplate, settings } = snapshot;
    const sources = await listNodeSources(db, sub.id);
    const signature = outputSignature(snapshot);
    const plan = localTemplate
      ? buildTemplatePlan(withAvailableSources(snapshot))
      : null;
    const output = await refreshOutput(db, snapshot, signature, plan);
    const runningUpdate = !includeTemplate && localTemplate?.template && await db.get(
      "SELECT id FROM resource_updates WHERE kind = 'template' AND resource_id = ? AND status = 'running'",
      [settings.templateId],
    );
    return {
      ...snapshot,
      inventory: includeTemplate ? snapshot.inventory
        : inventory.filter((node) => !node.source_missing && (!node.source_excluded || referenced.has(node.id))),
      sources,
      ...(localTemplate && !includeTemplate
        ? {
            localTemplate: {
              template: localTemplate.template
                ? resourceSummary(localTemplate.template, localTemplate.ruleSets)
                : null,
              runningUpdateId: runningUpdate?.id ?? null,
              ruleSets: (localTemplate.ruleSets || []).map((set) => ({
                id: set.id,
                name: set.name,
                revision: set.revision,
                count: set.rules.length,
                unsupported: set.rules.filter(
                  (rule) => rule.enabled !== false && rule.unsupported,
                ).length,
              })),
              error: localTemplate.error,
            },
          }
        : {}),
      routing: plan
        ? {
            defaultPolicy: plan.defaultPolicy,
            memberAliases: plan.memberAliases,
            groups: plan.groups.map((group) => ({
              name: group.name,
              type: group.type,
              members: group.members,
              explicit: group.explicit,
            })),
            issues: plan.issues,
            ruleCount: plan.ruleCount,
            unsupportedCount: plan.unsupportedCount,
            unsupportedRules: plan.unsupportedRules,
            ignoredUnsupportedCount: plan.ignoredUnsupportedCount,
            compatibilityVersion: plan.compatibilityVersion,
            adaptableRules: plan.adaptableRules,
            adaptedRules: plan.adaptedRules,
            emptyGroups: plan.emptyGroups,
            runtimeRequirements: plan.runtimeRequirements,
          }
        : null,
      signature,
      revision,
      output: outputStatus(output),
    };
  });
}

async function currentContent(path, { requireCurrent = false } = {}) {
  return withTransaction(async (db) => {
    const sub = await subscription(path);
    let cached = await db.get(
      "SELECT * FROM subscription_outputs WHERE subscription_id = ?",
      [sub.id],
    );
    const { value: revision } = await db.get(
      "SELECT value FROM configuration_revision WHERE id = 1",
    );
    if (!cached || !currentCompiler(cached) || cached.input_revision !== revision) {
      const { snapshot } = await loadSnapshot(db, sub);
      cached = await refreshOutput(db, snapshot, outputSignature(snapshot));
    }
    if (!cached?.content || (requireCurrent && cached.error)) fail(cached?.error || "请先添加并启用节点");
    return cached.content;
  });
}

module.exports = { referencedNodeIds, subscription, readWorkspace, currentContent };
