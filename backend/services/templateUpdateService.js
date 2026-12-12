const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const core = require("../utils/templates/subconverterImporter");
const { downloadText } = require("../utils/templates/download");
const { dbQuery, dbRun, withTransaction } = require("../utils/database/operations");
const library = require("./templates/resources");
const registry = require("./ruleSetRegistry");
const ApiError = require("../utils/ApiError");

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const fail = (message, code = 400) => { throw new ApiError(code, message); };
const ruleKey = rule => JSON.stringify([rule.type, rule.value, rule.target, rule.options || []]);
const target = set => set.source?.target || set.rules[0]?.target || "PROXY";
const sourceKey = set => JSON.stringify([set.source?.updateUrl || set.source?.url || "", set.source?.inline || "", set.source?.provider || "", target(set)]);

// Keep local additions, removals and enable/disable choices while replacing the
// upstream portion. Matching rules retain IDs used by subscription settings.
function mergeRules(previous, incoming) {
  let baseline;
  try {
    baseline = previous.source?.snapshot
      ? core.parseRuleContent(previous.source.snapshot, target(incoming), previous.source)
      : previous.rules;
  } catch {
    // Old imports did not retain parser metadata; exact matches still retain IDs.
    baseline = previous.rules;
  }
  const baseKeys = new Set(baseline.map(ruleKey));
  const local = new Map(previous.rules.map(rule => [ruleKey(rule), rule]));
  const nextKeys = new Set(incoming.rules.map(ruleKey));
  const rules = incoming.rules
    .filter(rule => !baseKeys.has(ruleKey(rule)) || local.has(ruleKey(rule)))
    .map(rule => local.get(ruleKey(rule)) || { ...rule, id: uuid() });
  for (const rule of previous.rules)
    if (!baseKeys.has(ruleKey(rule)) && !nextKeys.has(ruleKey(rule))) rules.push(rule);
  return rules;
}

function resourceAddress(kind, value) {
  if (kind === "template") return value.updateUrl || library.defaultTemplateUpdateUrl(value);
  return value.source?.updateUrl || value.source?.url || "";
}

function loader(download, signal) {
  const cache = new Map(), waiting = [];
  let running = 0, bytes = 0;
  return url => {
    url = core.normalizeUrl(url);
    if (cache.has(url)) return cache.get(url);
    if (cache.size >= 150) return Promise.reject(new Error("引用资源超过 150 个"));
    const task = (async () => {
      if (running >= 6) await new Promise(resolve => waiting.push(resolve));
      running++;
      try {
        if (signal.aborted) throw new Error("更新超时，请重试");
        const text = await download(url, { signal });
        if (typeof text !== "string" || /^\s*(<!doctype|<html)/i.test(text)) throw new Error("来源返回的不是规则文本");
        const size = Buffer.byteLength(text);
        bytes += size;
        if (size > 10 * 1024 * 1024 || bytes > 64 * 1024 * 1024) throw new Error("规则资源超过大小限制");
        return text;
      } finally { running--; waiting.shift()?.(); }
    })();
    cache.set(url, task);
    return task;
  };
}

async function refreshedSet(set, load) {
  const url = core.normalizeUrl(resourceAddress("ruleset", set));
  const text = await load(url);
  const rules = core.parseRuleContent(text, target(set), set.source);
  if (!rules.length && set.rules.length) fail("来源没有可用规则，已保留原内容");
  if (rules.some(rule => rule.unsupported)) fail("来源包含无法转换的规则，已保留原内容");
  const next = { ...set, rules, incomplete: false, source: { ...set.source, url: set.source?.url || url, snapshot: text, sha256: sha(text), retrievedAt: now() } };
  next.rules = mergeRules(set, next);
  return next;
}

async function prepareTemplate(template, sets, address, load) {
  const original = template.importOrigin;
  // Manually assembled templates have no remote root. Refresh their referenced
  // lists together and keep their locally designed groups and priorities.
  if (!address && !original?.originalText) {
    const updated = await Promise.all(sets.map(set => resourceAddress("ruleset", set) ? refreshedSet(set, load) : set));
    return { template, sets: updated };
  }
  const text = address ? await load(address) : original.originalText;
  const textHash = sha(text);
  const sourceChanged = address && address !== original?.sourceUrl;
  const format = sourceChanged ? "auto" : original?.format || "auto";
  const parsed = core.parseConfig(text, format, address || original?.fileName);
  for (const [index, entry] of parsed.entries.entries()) {
    const previous = sets.find(set => set.source?.index === index && target(set) === entry.group);
    if (previous?.source?.updateUrl && previous.source.updateUrl !== previous.source.url) {
      if (entry.source.startsWith("[]RULE-SET,")) {
        entry.updateUrl = previous.source.updateUrl;
        continue;
      }
      if (entry.source.startsWith("[]")) continue;
      const prefix = entry.source.match(/^(clash-domain|clash-ipcidr|clash-classic|surge):/)?.[0] || "";
      entry.source = prefix + core.normalizeUrl(previous.source.updateUrl);
    }
  }
  const result = await core.resolveConfig(parsed, { load, baseUrl: address || original?.sourceUrl || "", name: template.name, id: uuid });
  if (result.status !== "ready") fail("来源或依赖未能完整解析，已保留原内容：" + result.issues.filter(issue => issue.blocking).slice(0, 2).map(issue => issue.value || issue.key).join("；"));
  if (result.ruleSets.some(set => set.rules.some(rule => rule.unsupported))) fail("来源包含无法转换的规则，已保留原内容");
  const used = new Set(), nextSets = [];
  for (const set of result.ruleSets) {
    const previous = sets.find(item => !used.has(item.id) && sourceKey(item) === sourceKey(set));
    const snapshot = result.template.snapshots.find(item => item.url === set.source.url);
    if (snapshot) Object.assign(set.source, { snapshot: snapshot.text, sha256: sha(snapshot.text), retrievedAt: now() });
    set.source.license = previous?.source?.license || (/raw\.githubusercontent\.com\/ACL4SSR\//i.test(set.source.url) ? "CC-BY-SA-4.0" : /raw\.githubusercontent\.com\/blackmatrix7\//i.test(set.source.url) ? "GPL-2.0" : "来源未声明，保留原文和来源地址");
    if (previous) {
      if (!set.rules.length && previous.rules.length && set.source.url) fail("来源没有可用规则，已保留原内容");
      used.add(previous.id);
      const source = { ...previous.source, ...set.source };
      if (previous.source?.updateUrl && previous.source.updateUrl !== previous.source.url)
        source.url = previous.source.url;
      nextSets.push({
        ...previous, rules: mergeRules(previous, set), incomplete: false,
        source,
      });
    } else if (!template.manualRuleSets) nextSets.push(set);
  }
  // Explicitly added local rule sets remain part of the template.
  nextSets.push(...sets.filter(set => !used.has(set.id) && !set.imported &&
    (!set.source?.url || (original?.originalText && set.source?.index === undefined))));
  if (template.manualRuleSets) {
    const refreshed = new Map(nextSets.map(set => [set.id, set]));
    nextSets.splice(0, nextSets.length, ...await Promise.all(sets.map(set =>
      refreshed.get(set.id) || (resourceAddress("ruleset", set) ? refreshedSet(set, load) : set))));
  }
  const next = {
    ...template,
    ...result.template,
    id: template.id,
    name: template.name,
    description: template.description,
    builtin: template.builtin,
    updateUrl: template.updateUrl,
    regionGroups: template.regionGroups ?? result.template.regionGroups,
    ruleSetIds: nextSets.map(set => set.id),
    importOrigin: {
      ...result.template.importOrigin,
      originalText: text,
      originalSha256: textHash,
      sourceCommit: !sourceChanged && textHash === original?.originalSha256 ? original.sourceCommit : undefined,
      defaultSourceUrl: sourceChanged ? original?.defaultSourceUrl ?? original?.sourceUrl ?? "" : original?.defaultSourceUrl,
      fileName: sourceChanged ? new URL(address).pathname.split("/").pop() : original?.fileName || address.split("/").pop(),
      updatedAt: now(),
    },
  };
  if (template.ruleSetTargets)
    next.ruleSetTargets = Object.fromEntries(next.ruleSetIds
      .filter(id => template.ruleSetTargets[id])
      .map(id => [id, template.ruleSetTargets[id]]));
  // Preserve group edits made locally. If upstream introduces an incompatible
  // destination, validation below rejects the whole update instead of breaking it.
  if (original?.originalText) {
    const baseline = core.parseConfig(original.originalText, original.format || "auto", original.fileName);
    const groups = values => (values || []).map(({ id, ...group }) => group);
    if (JSON.stringify(groups(template.policyGroups)) !== JSON.stringify(groups(baseline.groups))) next.policyGroups = template.policyGroups;
    if (template.chainGroup !== (baseline.settings.subscribemanager_chain_group || null)) next.chainGroup = template.chainGroup;
    const last = baseline.entries.at(-1)?.source;
    const baselineDefault = last && /^\[\](FINAL|MATCH)$/.test(last) ? baseline.entries.at(-1).group : "PROXY";
    if (template.defaultPolicy !== baselineDefault) next.defaultPolicy = template.defaultPolicy;
  } else if (template.revision > 1) {
    // Legacy edited copies have no original group baseline. Keep their local
    // choices; subscription validation can reject an incompatible upstream.
    next.policyGroups = template.policyGroups || [];
    next.defaultPolicy = template.defaultPolicy;
    next.chainGroup = template.chainGroup || null;
  }
  for (const snapshot of next.snapshots) snapshot.sha256 = sha(snapshot.text);
  return { template: next, sets: nextSets };
}

function sameResource(a, b) {
  const simplify = value => {
    const { revision, updatedAt, snapshots, importOrigin, source, incomplete, ...content } = value;
    if (incomplete) content.incomplete = true;
    if (source) {
      const { snapshot, retrievedAt, updatedAt, ...metadata } = source;
      content.source = metadata;
    }
    if (importOrigin) {
      const { importedAt, updatedAt, ...origin } = importOrigin;
      content.importOrigin = origin;
    }
    if (content.policyGroups) content.policyGroups = content.policyGroups.map(({ id, ...group }) => group);
    return JSON.parse(JSON.stringify(content));
  };
  return isDeepStrictEqual(simplify(a), simplify(b));
}

async function applyUpdate(kind, before, next, jobId) {
  return withTransaction(async db => {
    const current = await library.getResource(kind, before.resource.id);
    if (current.revision !== before.resource.revision) fail("更新期间内容已被修改，请重新更新", 409);
    for (const set of before.sets) {
      const value = await library.getResource("ruleset", set.id);
      if (value.revision !== set.revision) fail("更新期间规则已被修改，请重新更新", 409);
    }
    const affectedIds = new Set(before.sets.map(set => set.id));
    if (kind === "ruleset") affectedIds.add(before.resource.id);
    const templates = (await db.all("SELECT body FROM local_templates")).map(row => JSON.parse(row.body));
    const affectedTemplates = new Set(templates.filter(template => template.id === next.template?.id ||
      template.ruleSetIds.some(id => affectedIds.has(id))).map(template => template.id));
    const workspaces = await db.all("SELECT s.path, w.settings FROM subscriptions s JOIN subscription_workspaces w ON s.id = w.subscription_id");
    const { readWorkspace } = require("./workspace/queries");
    const validPaths = [];
    for (const row of workspaces) {
      if (affectedTemplates.has(JSON.parse(row.settings).templateId)) {
        const snapshot = await readWorkspace(row.path);
        if (snapshot.output.current) validPaths.push(row.path);
      }
    }
    let changed = 0;
    const previous = new Map(before.sets.map(set => [set.id, set]));
    if (kind === "ruleset") previous.set(before.resource.id, before.resource);
    let shared = new Map();
    if (next.template) {
      // Another template may still need the old upstream position for its next refresh.
      const positionsChanged = new Map();
      for (const set of next.sets) {
        const old = previous.get(set.id);
        if (old && old.source?.index !== set.source?.index && templates.some(template =>
          template.id !== next.template.id && template.ruleSetIds.includes(set.id),
        )) {
          const id = uuid();
          positionsChanged.set(set.id, id);
          set.id = id;
        }
      }
      registry.remapTemplateRules(next.template, positionsChanged);
      const newPositions = new Set(positionsChanged.values());
      shared = await registry.findReusable(
        db, next.sets.filter(set => !previous.has(set.id) && !newPositions.has(set.id)),
        [...previous.keys()],
      );
      registry.remapTemplateRules(next.template, shared);
    }
    for (const set of next.sets) {
      if (shared.has(set.id)) continue;
      const old = previous.get(set.id);
      if (!old || !sameResource(old, set)) {
        set.revision = (old?.revision || 0) + 1;
        await library.writeResource(db, "ruleset", set);
        changed++;
      }
    }
    if (next.template) {
      library.validateTemplate(next.template);
      if (!sameResource(before.resource, next.template)) {
        next.template.revision = before.resource.revision + 1;
        await library.writeResource(db, "template", next.template);
        changed++;
      }
    }
    for (const path of validPaths) {
      const snapshot = await readWorkspace(path);
      if (!snapshot.output.current) fail("更新后的规则无法用于当前订阅，已保留原内容：" + snapshot.output.error);
    }
    const result = { changed, ruleCount: next.sets.reduce((sum, set) => sum + set.rules.length, 0), resourceId: before.resource.id };
    await db.run("UPDATE resource_updates SET status = 'ready', result = ?, updated_at = ? WHERE id = ?", [JSON.stringify(result), now(), jobId]);
    return result;
  });
}

async function runUpdate(id, kind, before, address, download) {
  const controller = new AbortController(), deadline = setTimeout(() => controller.abort(), 120000);
  try {
    const load = loader(download, controller.signal);
    const next = kind === "template"
      ? await prepareTemplate(before.resource, before.sets, address, load)
      : { sets: [await refreshedSet(before.resource, load)] };
    if (controller.signal.aborted) fail("更新超时，请重试");
    await applyUpdate(kind, before, next, id);
  } catch (error) {
    await dbRun("UPDATE resource_updates SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", [error.message, now(), id]);
  } finally { controller.abort(); clearTimeout(deadline); }
}

async function startUpdate(kind, resourceId, revision, download = downloadText) {
  if (!["template", "ruleset"].includes(kind)) fail("资源类型不正确");
  const initial = await withTransaction(async db => {
    const resource = await library.getResource(kind, resourceId);
    if (resource.revision !== revision) fail("内容已被修改，请刷新后重试", 409);
    const running = await db.get("SELECT id FROM resource_updates WHERE kind = ? AND resource_id = ? AND status = 'running'", [kind, resourceId]);
    if (running) return { id: running.id };
    const address = resourceAddress(kind, resource);
    const sets = kind === "template" ? await Promise.all(resource.ruleSetIds.map(id => library.getResource("ruleset", id))) : [];
    if (kind === "template" ? !library.templateCanUpdate(resource, sets) : !address)
      fail("这个资源没有更新来源，请先填写来源地址");
    const id = uuid();
    await db.run("INSERT INTO resource_updates (id, kind, resource_id, status, updated_at) VALUES (?, ?, ?, 'running', ?)", [id, kind, resourceId, now()]);
    return { id, before: { resource, sets }, address };
  });
  if (!initial.before) return { id: initial.id };
  const task = runUpdate(initial.id, kind, initial.before, initial.address, download);
  task.catch(() => {});
  return { id: initial.id, task };
}

async function getUpdate(id) {
  const [row] = await dbQuery("SELECT * FROM resource_updates WHERE id = ?", [id]);
  if (!row) fail("更新记录不存在", 404);
  return { id, kind: row.kind, resourceId: row.resource_id, status: row.status, error: row.error, updatedAt: row.updated_at, result: row.result ? JSON.parse(row.result) : null };
}

module.exports = { startUpdate, getUpdate, mergeRules, resourceAddress };
